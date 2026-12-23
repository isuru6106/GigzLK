export type VerificationDeliveryInput = {
  notificationId: string;
  recipientEmail: string;
  expiresAt: Date;
} & (
  | {
      templateId?: 'email-verification-v1';
      verificationUrl: string;
      resetUrl?: never;
    }
  | {
      templateId: 'password-reset-v1';
      resetUrl: string;
      verificationUrl?: never;
    }
);

export type VerificationDeliveryResult =
  | {
      outcome: 'ACCEPTED';
      providerReference: string;
    }
  | {
      outcome: 'NOT_SENT';
      retryable: boolean;
    }
  | {
      outcome: 'MAY_HAVE_BEEN_SENT';
    };

export interface VerificationDelivery {
  send(input: VerificationDeliveryInput): Promise<VerificationDeliveryResult>;
}

/** Bound the wait, not the provider's side effects. Uncertainty never permits resend. */
export async function boundedVerificationDelivery(
  delivery: VerificationDelivery,
  input: VerificationDeliveryInput,
): Promise<VerificationDeliveryResult> {
  const unknown: VerificationDeliveryResult = { outcome: 'MAY_HAVE_BEEN_SENT' };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve()
        .then(() => delivery.send(input))
        .then((value: unknown): VerificationDeliveryResult => {
          if (!value || typeof value !== 'object' || Array.isArray(value))
            return unknown;
          const result = value as Record<string, unknown>;
          const keys = Object.keys(result);
          if (
            result.outcome === 'ACCEPTED' &&
            keys.length === 2 &&
            keys.includes('outcome') &&
            keys.includes('providerReference') &&
            typeof result.providerReference === 'string' &&
            /^[\x21-\x7E]{1,200}$/.test(result.providerReference)
          )
            return {
              outcome: 'ACCEPTED',
              providerReference: result.providerReference,
            };
          if (
            result.outcome === 'NOT_SENT' &&
            keys.length === 2 &&
            keys.includes('outcome') &&
            keys.includes('retryable') &&
            typeof result.retryable === 'boolean'
          )
            return { outcome: 'NOT_SENT', retryable: result.retryable };
          return unknown;
        })
        // Handles synchronous throws, rejected/late promises and malformed results.
        // Never retain/log raw provider errors or echoed payload fields.
        .catch(() => unknown),
      new Promise<VerificationDeliveryResult>((resolve) => {
        timer = setTimeout(() => resolve(unknown), 10_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Local simulation only.
 *
 * Does not send email, log payloads or retain recipient addresses and links.
 */
export class LocalVerificationDelivery implements VerificationDelivery {
  constructor(
    private readonly simulatedResult:
      | 'ACCEPTED'
      | 'RETRYABLE_FAILURE'
      | 'PERMANENT_FAILURE'
      | 'UNKNOWN' = 'ACCEPTED',
  ) {}

  send(input: VerificationDeliveryInput): Promise<VerificationDeliveryResult> {
    if (this.simulatedResult === 'RETRYABLE_FAILURE') {
      return Promise.resolve({
        outcome: 'NOT_SENT',
        retryable: true,
      });
    }

    if (this.simulatedResult === 'PERMANENT_FAILURE') {
      return Promise.resolve({
        outcome: 'NOT_SENT',
        retryable: false,
      });
    }

    if (this.simulatedResult === 'UNKNOWN') {
      return Promise.resolve({
        outcome: 'MAY_HAVE_BEEN_SENT',
      });
    }

    return Promise.resolve({
      outcome: 'ACCEPTED',
      providerReference: `local-simulation:${input.notificationId}`,
    });
  }
}
