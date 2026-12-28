import type {
  VerificationDelivery,
  VerificationDeliveryInput,
  VerificationDeliveryResult,
} from './verification-delivery';
import { boundedVerificationDelivery } from './verification-delivery';
import { VerificationDeliveryRepository } from './verification-delivery.repository';
import { VerificationPayloadCrypto } from './verification-payload.crypto';

export class VerificationDeliveryWorker {
  private running = false;
  private providerPending = false;
  constructor(
    private readonly repository: VerificationDeliveryRepository,
    private readonly encryption: VerificationPayloadCrypto,
    private readonly delivery: VerificationDelivery,
  ) {}

  async runOnce(): Promise<'IDLE' | 'RECORDED' | 'CLAIM_LOST'> {
    // Reserve before the first await, including concurrent runOnce callers.
    if (this.running) return 'IDLE';
    this.running = true;
    try {
      await this.repository.recoverUnavailable();
      await this.repository.deleteExpiredMetadata();
      // Maintenance may continue, but never claim/consume attempts while a send
      // has timed out without actually settling at the provider boundary.
      if (this.providerPending) return 'IDLE';
      return await this.processOnce();
    } finally {
      this.running = false;
    }
  }

  private trackDelivery(input: VerificationDeliveryInput) {
    this.providerPending = true;
    return Promise.resolve()
      .then(() => this.delivery.send(input))
      .then(
        (result) => {
          this.providerPending = false;
          return result;
        },
        (error) => {
          this.providerPending = false;
          throw error;
        },
      );
  }

  private async processOnce(): Promise<'IDLE' | 'RECORDED' | 'CLAIM_LOST'> {
    const notification = await this.repository.claimNext();

    if (!notification) {
      return 'IDLE';
    }

    const claimId = notification.claimId;

    if (!claimId) {
      throw new Error('Claimed notification has no claim ID');
    }

    let result: VerificationDeliveryResult;
    let payload:
      | {
          recipientEmail: string;
          link: string;
        }
      | undefined;

    try {
      if (!notification.payload) {
        throw new Error('Verification payload unavailable');
      }

      const decoded: unknown = JSON.parse(
        this.encryption.decrypt(notification.payload, {
          notificationId: notification.id,
          callerId: notification.callerId,
        }),
      );

      if (
        typeof decoded !== 'object' ||
        decoded === null ||
        !('recipientEmail' in decoded) ||
        typeof decoded.recipientEmail !== 'string' ||
        !['email-verification-v1', 'password-reset-v1'].includes(
          notification.templateId,
        ) ||
        Object.keys(decoded).length !== 2 ||
        typeof (notification.templateId === 'password-reset-v1'
          ? (decoded as Record<string, unknown>).resetUrl
          : (decoded as Record<string, unknown>).verificationUrl) !== 'string'
      ) {
        throw new Error('Invalid stored verification payload');
      }

      payload = {
        recipientEmail: decoded.recipientEmail,
        link:
          notification.templateId === 'password-reset-v1'
            ? (decoded as Record<string, string>).resetUrl
            : (decoded as Record<string, string>).verificationUrl,
      };
    } catch {
      // No provider call occurred. Retry within the existing attempt limit.
      // Never log the encrypted or decrypted payload.
      result = {
        outcome: 'NOT_SENT',
        retryable: true,
      };

      return (await this.repository.recordResult(
        notification.id,
        claimId,
        result,
      ))
        ? 'RECORDED'
        : 'CLAIM_LOST';
    }

    const now = Date.now();

    if (
      !notification.claimExpiresAt ||
      notification.claimExpiresAt.getTime() <= now
    ) {
      return 'CLAIM_LOST';
    }

    if (notification.sendBefore.getTime() <= now) {
      result = {
        outcome: 'NOT_SENT',
        retryable: false,
      };
    } else if (!(await this.repository.canDispatch(notification.id, claimId))) {
      result = {
        outcome: 'NOT_SENT',
        retryable: false,
      };
    } else {
      try {
        result = await boundedVerificationDelivery(
          { send: (input) => this.trackDelivery(input) },
          {
            notificationId: notification.id,
            recipientEmail: payload.recipientEmail,
            ...(notification.templateId === 'password-reset-v1'
              ? {
                  templateId: 'password-reset-v1' as const,
                  resetUrl: payload.link,
                }
              : { verificationUrl: payload.link }),
            expiresAt: notification.expiresAt,
          },
        );
      } catch {
        // A thrown provider error does not prove the email was not sent.
        result = {
          outcome: 'MAY_HAVE_BEEN_SENT',
        };
      }
    }

    // Keep database failures outside the provider catch:
    // an uncertain database write must not trigger another send.
    return (await this.repository.recordResult(
      notification.id,
      claimId,
      result,
    ))
      ? 'RECORDED'
      : 'CLAIM_LOST';
  }
}
