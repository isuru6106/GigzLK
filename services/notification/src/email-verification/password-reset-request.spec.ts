import { validatePasswordResetRequest } from './password-reset-request';
import { VerificationRequestFingerprint } from './verification-request.fingerprint';

describe('password reset delivery DTO', () => {
  const policy = {
    origin: 'https://example.test',
    pathname: '/reset-password',
  };
  const input = {
    requestId: '11111111-1111-4111-8111-111111111111',
    recipientEmail: 'user@example.test',
    resetUrl: 'https://example.test/reset-password#synthetic',
    expiresAt: '2030-01-01T00:00:00.000Z',
    templateId: 'password-reset-v1',
  };
  it('accepts only the exact reset shape and requires a separately configured HTTPS URL policy', () => {
    expect(
      validatePasswordResetRequest(input, input.requestId, policy),
    ).toEqual(input);
    expect(() =>
      validatePasswordResetRequest(input, input.requestId),
    ).toThrow();
    for (const patch of [
      { extra: true },
      { verificationUrl: input.resetUrl },
      { templateId: 'email-verification-v1' },
      { recipientEmail: 'x'.repeat(255) },
      { resetUrl: 'x'.repeat(2049) },
      { resetUrl: 'http://example.test/reset-password#token' },
      { resetUrl: 'https://foreign.test/reset-password#token' },
      { resetUrl: 'https://example.test/verify#token' },
      { resetUrl: 'https://example.test/reset-password?token=x' },
      { expiresAt: '2030-01-01T00:00:00Z' },
      { recipientEmail: 'a@example.test\r\nBcc:b@example.test' },
    ])
      expect(() =>
        validatePasswordResetRequest(
          { ...input, ...patch },
          input.requestId,
          policy,
        ),
      ).toThrow();
    expect(() =>
      validatePasswordResetRequest(
        input,
        '22222222-2222-4222-8222-222222222222',
        policy,
      ),
    ).toThrow();
  });
  it('binds purpose in retry fingerprints without replacing caller/request identity', () => {
    const f = new VerificationRequestFingerprint(
      'fixture',
      new Map([['fixture', Buffer.alloc(32, 1)]]),
    );
    const reset = validatePasswordResetRequest(input, input.requestId, policy);
    const verified = {
      requestId: input.requestId,
      recipientEmail: input.recipientEmail,
      verificationUrl: input.resetUrl,
      expiresAt: input.expiresAt,
      templateId: 'email-verification-v1' as const,
    };
    expect(f.calculate('caller', reset)).not.toEqual(
      f.calculate('caller', verified),
    );
    expect(f.calculate('caller', reset)).not.toEqual(
      f.calculate('other', reset),
    );
  });
});
