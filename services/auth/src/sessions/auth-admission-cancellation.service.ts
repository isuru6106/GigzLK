import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { DatabaseService } from '../database.service';
import type { Prisma } from '../generated/prisma/client';
import type { AuthRecoveryAuthority } from './auth-session-recovery.service';
import {
  admissionUnavailable,
  lockAdmissionControl,
} from './auth-admission-lock';

export type CancellationInput = AuthRecoveryAuthority & {
  namespaceId: string;
  attemptComponent: string;
};
// Optional request-bound observation/permit checks for a reviewed executor.
// These do not replace current grant checks or establish COMMIT settlement.
export type AdmissionCancellationHooks = Readonly<{
  context: Readonly<{ binding: CancellationInput & { epoch: string } }>;
  afterRowLock(): void;
  beforeFinalMutation(): void;
}>;

@Injectable()
export class AuthAdmissionCancellationService {
  constructor(private readonly database: DatabaseService) {}

  // Internal browser-recovery operation.
  // Background reconciliation after the recovery deadline needs a
  // separately authorized internal path.
  async cancel(input: CancellationInput): Promise<{ status: 'CANCELLED' }> {
    return this.run(input);
  }

  // Internal worker path only, with separately resolved current local authority.
  // Deliberately usable beyond the ordinary browser recovery deadline.
  async cancelForRecovery(
    input: CancellationInput & { epoch: string },
    requireCurrentPermission: (tx: Prisma.TransactionClient) => Promise<void>,
    limits: Readonly<{ global: number; perCaller: number }>,
    hooks?: AdmissionCancellationHooks,
  ): Promise<{ status: 'CANCELLED' }> {
    if (
      hooks &&
      (!input ||
        (
          [
            'callerIssuer',
            'audience',
            'contextBinding',
            'namespaceId',
            'epoch',
            'attemptComponent',
          ] as const
        ).some((key) => hooks.context?.binding?.[key] !== input[key]))
    )
      throw admissionUnavailable();
    if (
      !/^[0-9a-f-]{36}$/i.test(input.epoch) ||
      !limits ||
      !Number.isSafeInteger(limits.global) ||
      !Number.isSafeInteger(limits.perCaller) ||
      limits.global < 1 ||
      limits.perCaller < 1 ||
      limits.perCaller > limits.global
    )
      throw admissionUnavailable();
    return this.run(input, {
      epoch: input.epoch,
      requireCurrentPermission,
      limits,
      hooks:
        hooks &&
        Object.freeze({
          context: Object.freeze({
            binding: Object.freeze({
              callerIssuer: input.callerIssuer,
              audience: input.audience,
              contextBinding: input.contextBinding,
              namespaceId: input.namespaceId,
              epoch: input.epoch,
              attemptComponent: input.attemptComponent,
            }),
          }),
          afterRowLock: hooks.afterRowLock.bind(hooks),
          beforeFinalMutation: hooks.beforeFinalMutation.bind(hooks),
        }),
    });
  }

  private async run(
    input: CancellationInput,
    recovery?: {
      epoch: string;
      requireCurrentPermission: (tx: Prisma.TransactionClient) => Promise<void>;
      limits: Readonly<{ global: number; perCaller: number }>;
      hooks?: AdmissionCancellationHooks;
    },
  ): Promise<{ status: 'CANCELLED' }> {
    const validUuid = (value: unknown): value is string =>
      typeof value === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        value,
      );

    const validBinding = (value: unknown): value is string =>
      typeof value === 'string' &&
      value.length > 0 &&
      value.length <= 255 &&
      value.trim() === value;

    if (
      !input ||
      input.audience !== 'MARKETPLACE' ||
      !validBinding(input.callerIssuer) ||
      !validBinding(input.contextBinding) ||
      !validUuid(input.namespaceId) ||
      !validUuid(input.attemptComponent)
    ) {
      throw this.unresolved();
    }

    const binding = {
      callerIssuer: input.callerIssuer,
      audience: input.audience,
      contextBinding: input.contextBinding,
      namespaceId: input.namespaceId,
      attemptComponent: input.attemptComponent,
    };

    try {
      return await this.database.client.$transaction(async (transaction) => {
        // Shared lock prevents consumption from racing cancellation.
        const control = await lockAdmissionControl(
          transaction,
          recovery?.hooks,
        );

        if (recovery) {
          const namespace = await transaction.authAdmissionNamespace.findUnique(
            { where: { id: binding.namespaceId } },
          );
          if (!namespace || namespace.epoch !== recovery.epoch)
            throw this.unresolved();
          await recovery.requireCurrentPermission(transaction);
          const where = {
            namespaceId_attemptComponent: {
              namespaceId: binding.namespaceId,
              attemptComponent: binding.attemptComponent,
            },
          };
          const fence =
            await transaction.authAdmissionCancellationFence.findUnique({
              where,
            });
          if (fence) {
            if (
              fence.callerIssuer !== binding.callerIssuer ||
              fence.audience !== binding.audience ||
              fence.contextBinding !== binding.contextBinding
            )
              throw this.unresolved();
          } else {
            const total =
              await transaction.authAdmissionCancellationFence.count();
            const caller =
              await transaction.authAdmissionCancellationFence.count({
                where: { callerIssuer: binding.callerIssuer },
              });
            if (
              total >= recovery.limits.global ||
              caller >= recovery.limits.perCaller
            )
              throw admissionUnavailable();
            recovery.hooks?.beforeFinalMutation();
            await transaction.authAdmissionCancellationFence.create({
              data: {
                ...binding,
                epoch: recovery.epoch,
                createdAt: control.now,
              },
            });
          }
        }

        const reservation =
          await transaction.authAdmissionReservation.findUnique({
            where: {
              namespaceId_attemptComponent: {
                namespaceId: binding.namespaceId,
                attemptComponent: binding.attemptComponent,
              },
            },
            include: { namespace: true },
          });

        if (!reservation && recovery) return { status: 'CANCELLED' as const };

        if (
          !reservation ||
          (recovery
            ? reservation.namespace.epoch !== recovery.epoch
            : reservation.namespace.epoch !== control.epoch) ||
          reservation.callerIssuer !== binding.callerIssuer ||
          reservation.audience !== binding.audience ||
          reservation.contextBinding !== binding.contextBinding ||
          reservation.operation !== '/internal/v1/auth/login'
        ) {
          throw this.unresolved();
        }

        const clocks = await transaction.$queryRaw<{ now: Date }[]>`
          SELECT clock_timestamp() AS "now"
        `;
        const now = clocks[0]?.now;

        if (!(now instanceof Date) || !Number.isSafeInteger(now.getTime())) {
          throw admissionUnavailable();
        }

        if (
          now.getTime() < reservation.createdAt.getTime() ||
          (!recovery &&
            reservation.recoveryExpiresAt.getTime() <= now.getTime())
        ) {
          throw this.unresolved();
        }

        // Match the existing writer/recovery lock order:
        // control first, then attempt, then session updates.
        const attempts = await transaction.$queryRaw<
          {
            id: string;
            callerIssuer: string;
            audience: string;
            contextBinding: string;
            state: string;
          }[]
        >`
          SELECT
            "id",
            "callerIssuer",
            "audience",
            "contextBinding",
            "state"
          FROM "AuthLoginAttempt"
          WHERE "reservationId" = ${reservation.id}::uuid
          FOR UPDATE
        `;

        const attempt = attempts[0];
        recovery?.hooks?.afterRowLock();

        if (
          (reservation.consumedAt !== null && !attempt) ||
          (reservation.consumedAt === null && attempt)
        ) {
          throw admissionUnavailable();
        }

        if (attempt) {
          if (
            attempt.callerIssuer !== binding.callerIssuer ||
            attempt.audience !== binding.audience ||
            attempt.contextBinding !== binding.contextBinding
          ) {
            throw admissionUnavailable();
          }

          const session = await transaction.authSession.findUnique({
            where: { loginAttemptId: attempt.id },
            select: {
              id: true,
              audience: true,
            },
          });

          if (
            (attempt.state === 'COMMITTED' && !session) ||
            (session && session.audience !== binding.audience)
          ) {
            throw admissionUnavailable();
          }

          if (session) {
            recovery?.hooks?.beforeFinalMutation();
            await transaction.authSession.updateMany({
              where: {
                id: session.id,
                loginAttemptId: attempt.id,
                audience: binding.audience,
                revokedAt: null,
              },
              data: { revokedAt: now },
            });
          }

          if (attempt.state !== 'CANCELLED') {
            recovery?.hooks?.beforeFinalMutation();
            await transaction.authLoginAttempt.update({
              where: { id: attempt.id },
              data: {
                state: 'CANCELLED',
                cancelledAt: now,
              },
            });
          }
        }

        if (reservation.state !== 'CANCELLED') {
          recovery?.hooks?.beforeFinalMutation();
          await transaction.authAdmissionReservation.update({
            where: { id: reservation.id },
            data: {
              state: 'CANCELLED',
              cancelledAt: now,
              reconciliationPending: false,
            },
          });
        } else if (reservation.reconciliationPending) {
          recovery?.hooks?.beforeFinalMutation();
          await transaction.authAdmissionReservation.update({
            where: { id: reservation.id },
            data: { reconciliationPending: false },
          });
        }

        return { status: 'CANCELLED' as const };
      });
    } catch (error) {
      if (
        error instanceof ConflictException ||
        error instanceof ForbiddenException
      ) {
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
