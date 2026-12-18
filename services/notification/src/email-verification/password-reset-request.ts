import {
  InvalidVerificationRequestError,
  validateVerificationRequest,
  type VerificationUrlPolicy,
} from './verification-request';

export interface PasswordResetRequest {
  requestId: string;
  recipientEmail: string;
  resetUrl: string;
  expiresAt: string;
  templateId: 'password-reset-v1';
}

export class InvalidPasswordResetRequestError extends Error {
  constructor() {
    super('Invalid password reset notification request');
  }
}

export function validatePasswordResetRequest(
  input: unknown,
  key: unknown,
  policy?: VerificationUrlPolicy,
): PasswordResetRequest {
  const fields = [
    'requestId',
    'recipientEmail',
    'resetUrl',
    'expiresAt',
    'templateId',
  ];
  if (
    !policy ||
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).length !== fields.length ||
    !fields.every((field) => Object.hasOwn(input, field))
  )
    throw new InvalidPasswordResetRequestError();
  const value = input as Record<string, unknown>;
  if (
    value.templateId !== 'password-reset-v1' ||
    typeof value.resetUrl !== 'string' ||
    /[\uD800-\uDFFF]/u.test(value.resetUrl) ||
    [...value.resetUrl].some(
      (c) => c.charCodeAt(0) <= 32 || c.charCodeAt(0) === 127 || c === '\\',
    )
  )
    throw new InvalidPasswordResetRequestError();
  // Reuse strict recipient/key/UTC/HTTPS and exact configured URL checks. The
  // mapping is validation only; the reset purpose/field names remain distinct.
  let request;
  try {
    request = validateVerificationRequest(
      {
        requestId: value.requestId,
        recipientEmail: value.recipientEmail,
        verificationUrl: value.resetUrl,
        expiresAt: value.expiresAt,
        templateId: 'email-verification-v1',
      },
      key,
      policy,
    );
  } catch (error) {
    if (error instanceof InvalidVerificationRequestError)
      throw new InvalidPasswordResetRequestError();
    throw error;
  }
  return {
    requestId: request.requestId,
    recipientEmail: request.recipientEmail,
    resetUrl: request.verificationUrl,
    expiresAt: request.expiresAt,
    templateId: 'password-reset-v1',
  };
}
