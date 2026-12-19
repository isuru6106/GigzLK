import { validatePasswordResetRequest } from './password-reset-request';
import { randomUUID } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';
import { DatabaseService } from '../database.service';
import { Prisma } from '../generated/prisma/client';
import { VerificationPayloadCrypto } from './verification-payload.crypto';
import { VerificationRequestFingerprint } from './verification-request.fingerprint';
import {
  canStartVerificationDelivery,
  validateVerificationRequest,
} from './verification-request';
import type { VerificationUrlPolicy } from './verification-request';

export class VerificationRequestConflictError extends Error {
  constructor() {
    super('Verification request ID is already bound to different input');
  }
}

export class VerificationDeliveryWindowError extends Error {
  constructor() {
    super('Verification delivery window has closed');
  }
}

export class VerificationNotificationRepository {
  constructor(
    private readonly database: DatabaseService,
    private readonly encryption: VerificationPayloadCrypto,
    private readonly fingerprints: VerificationRequestFingerprint,
    private readonly urlPolicy: VerificationUrlPolicy,
    private readonly resetUrlPolicy?: VerificationUrlPolicy,
  ) {}

  acceptReset(callerId: string, input: unknown, idempotencyKey: unknown) {
    if (!this.resetUrlPolicy)
      throw new ServiceUnavailableException(
        'Reset delivery policy unavailable',
      );
    return this.accept(callerId, input, idempotencyKey, 'password-reset-v1');
  }
  async accept(
    callerId: string,
    input: unknown,
    idempotencyKey: unknown,
    purpose:
      'email-verification-v1' | 'password-reset-v1' = 'email-verification-v1',
  ) {
    const request =
      purpose === 'password-reset-v1'
        ? validatePasswordResetRequest(
            input,
            idempotencyKey,
            this.resetUrlPolicy,
          )
        : validateVerificationRequest(input, idempotencyKey, this.urlPolicy);

    // Also validates the caller before querying storage.
    const fingerprint = this.fingerprints.calculate(callerId, request);

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.database.$transaction(
          async (tx) => {
            const previous = await tx.verificationNotification.findUnique({
              where: {
                callerId_requestId: {
                  callerId,
                  requestId: request.requestId,
                },
              },
            });

            // Check existing requests before applying the delivery cutoff.
            if (previous) {
              const expected = this.fingerprints.calculate(
                callerId,
                request,
                previous.fingerprintKeyId,
              );

              if (expected !== previous.fingerprint) {
                throw new VerificationRequestConflictError();
              }

              return {
                created: false,
                notification: this.toResponse(previous),
              };
            }

            const now = new Date();

            if (!canStartVerificationDelivery(request.expiresAt, now)) {
              throw new VerificationDeliveryWindowError();
            }

            const notificationId = randomUUID();
            const expiresAt = new Date(request.expiresAt);

            const encrypted = this.encryption.encrypt(
              JSON.stringify({
                recipientEmail: request.recipientEmail,
                ...(request.templateId === 'password-reset-v1'
                  ? { resetUrl: request.resetUrl }
                  : { verificationUrl: request.verificationUrl }),
              }),
              { notificationId, callerId },
            );

            // Explicit SQL column list is required by the restricted API LOGIN.
            // Prisma create may materialize client defaults into protected columns.
            // Explicit Z-bearing strings preserve instants even when the raw adapter
            // or PostgreSQL session uses a non-UTC timezone.
            const rows = await tx.$queryRaw<
              Array<{
                id: string;
                requestId: string;
                status: string;
                deliveryOutcome: string;
                expiresAtMs: number;
                attempts: number;
                cancellationRequested: boolean;
              }>
            >`INSERT INTO "VerificationNotification" ("id","callerId","requestId","fingerprint","fingerprintKeyId","templateId","expiresAt","sendBefore","metadataDeleteAfter","nextAttemptAt","createdAt","updatedAt")
              VALUES (${notificationId}::uuid,${callerId},${request.requestId}::uuid,${fingerprint},${this.fingerprints.activeKeyId},${request.templateId},(${expiresAt.toISOString()}::timestamptz),(${new Date(expiresAt.getTime() - 120_000).toISOString()}::timestamptz),(${new Date(expiresAt.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString()}::timestamptz),(${now.toISOString()}::timestamptz),(${now.toISOString()}::timestamptz),(${now.toISOString()}::timestamptz))
              RETURNING "id","requestId","status","deliveryOutcome",(extract(epoch from "expiresAt")*1000)::float8 AS "expiresAtMs","attempts","cancellationRequested"`;
            const notification = rows[0];
            if (!notification)
              throw Error('Notification acceptance unavailable');
            await tx.verificationPayload.create({
              data: {
                notificationId,
                ciphertext: Buffer.from(encrypted.ciphertext),
                nonce: Buffer.from(encrypted.nonce),
                authenticationTag: Buffer.from(encrypted.authenticationTag),
                encryptionKeyId: encrypted.encryptionKeyId,
              },
            });

            return {
              created: true,
              notification: this.toResponse({
                ...notification,
                expiresAt: new Date(notification.expiresAtMs),
              }),
            };
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          },
        );
      } catch (error) {
        const retryable =
          error instanceof Prisma.PrismaClientKnownRequestError &&
          (error.code === 'P2034' ||
            error.code === 'P2002' ||
            (error.code === 'P2010' &&
              ['23505', '40001', '40P01'].includes(
                String(
                  error.meta?.code ??
                    (
                      error.meta?.driverAdapterError as
                        { cause?: { originalCode?: unknown } } | undefined
                    )?.cause?.originalCode,
                ),
              )));

        if (!retryable || attempt === 2) {
          throw error;
        }
      }
    }

    throw new Error('Verification notification could not be accepted');
  }

  async findById(callerId: string, notificationId: string) {
    const notification = await this.database.verificationNotification.findFirst(
      {
        where: {
          id: notificationId,
          callerId,
        },
      },
    );

    return notification ? this.toResponse(notification) : null;
  }

  async findByRequestId(callerId: string, requestId: string) {
    const notification =
      await this.database.verificationNotification.findUnique({
        where: {
          callerId_requestId: {
            callerId,
            requestId,
          },
        },
      });

    return notification ? this.toResponse(notification) : null;
  }

  private toResponse(notification: {
    id: string;
    requestId: string;
    status: string;
    deliveryOutcome: string;
    expiresAt: Date;
    attempts: number;
    cancellationRequested: boolean;
  }) {
    return {
      notificationId: notification.id,
      requestId: notification.requestId,
      status: notification.status,
      deliveryOutcome: notification.deliveryOutcome,
      expiresAt: notification.expiresAt.toISOString(),
      attempts: notification.attempts,
      cancellationRequested: notification.cancellationRequested,
    };
  }
}
