import { BadRequestException } from '@nestjs/common';
import { createNativeBrowserAccounts } from './browser-account-adapter';

describe('native browser account adapter', () => {
  function fixture(v1Issuer = true) {
    const register = jest.fn().mockResolvedValue({
      id: 'private-account',
      status: 'PENDING_VERIFICATION',
    });
    const verify = jest.fn().mockResolvedValue({ status: 'VERIFIED' });
    const issue = jest.fn().mockResolvedValue({
      proofId: 'private-proof',
      token: 'private-token',
      expiresAt: new Date(),
    });
    const consume = jest.fn().mockResolvedValue({ status: 'PASSWORD_RESET' });
    const reserve = jest.fn().mockResolvedValue({
      proof: { scope: 'original' },
      operationId: '11111111-1111-4111-8111-111111111111',
      status: 'NEW',
    });
    const admit = jest.fn().mockResolvedValue({
        operationId: '11111111-1111-4111-8111-111111111111',
        decision: 'ISSUE_ALLOWED',
      }),
      requireAvailable = jest.fn().mockResolvedValue(undefined),
      uncertain = jest.fn().mockResolvedValue(undefined);
    const deliver = jest.fn().mockResolvedValue(undefined);
    const adapter = createNativeBrowserAccounts({
      registration: { register },
      verification: { verify },
      reset: { consume },
      browserResetIssuer: v1Issuer
        ? { policy: 'PASSWORD_RESET_V1', issue }
        : undefined,
      resetRequest: { reserve, deliver, requireAvailable, uncertain },
      resetRate: { admit },
      resetRateProof: () => Promise.resolve({ original: true }),
      resetConsumptionProof: () =>
        Promise.resolve({ scope: 'independent-reset-consumer' }),
    });
    return {
      adapter,
      register,
      verify,
      issue,
      consume,
      reserve,
      deliver,
      admit,
      requireAvailable,
      uncertain,
    };
  }
  it('suppresses native IDs and proof material from browser-safe results', async () => {
    const f = fixture(),
      signal = new AbortController().signal;
    await expect(
      f.adapter.register(
        { email: 'a@b.invalid', password: 'long enough password' },
        signal,
      ),
    ).resolves.toEqual({ status: 'REGISTERED' });
    await expect(
      f.adapter.verify({ token: 'a'.repeat(64) }, signal),
    ).resolves.toEqual({ status: 'VERIFIED' });
    await expect(
      f.adapter.requestReset({ email: 'a@b.invalid' }, signal),
    ).resolves.toEqual({ status: 'RESET_REQUEST_ACCEPTED' });
    expect(f.deliver).toHaveBeenCalledTimes(1);
    await expect(
      f.adapter.confirmReset(
        { token: 'original-token', newPassword: 'long enough new password' },
        signal,
      ),
    ).resolves.toEqual({ status: 'PASSWORD_RESET' });
    expect(f.consume).toHaveBeenCalledWith(
      { scope: 'independent-reset-consumer' },
      'original-token',
      'long enough new password',
    );
  });
  it('retained reset identity never issues or sends a replacement proof', async () => {
    const f = fixture();
    f.reserve.mockResolvedValue({
      proof: { scope: 'original' },
      status: 'EXISTING',
    });
    await expect(
      f.adapter.requestReset(
        { email: 'a@b.invalid' },
        new AbortController().signal,
      ),
    ).resolves.toEqual({ status: 'RESET_REQUEST_ACCEPTED' });
    expect(f.issue).not.toHaveBeenCalled();
    expect(f.deliver).not.toHaveBeenCalled();
  });
  it('authoritatively absent account has the same safe accepted result', async () => {
    const f = fixture();
    f.reserve.mockResolvedValue(null);
    await expect(
      f.adapter.requestReset(
        { email: 'missing@b.invalid' },
        new AbortController().signal,
      ),
    ).resolves.toEqual({ status: 'RESET_REQUEST_ACCEPTED' });
    expect(f.issue).not.toHaveBeenCalled();
  });
  it('delivery uncertainty is enumeration-safe acceptance only and never retries issuance', async () => {
    const f = fixture();
    f.deliver.mockRejectedValue(Error('unavailable'));
    await expect(
      f.adapter.requestReset(
        { email: 'a@b.invalid' },
        new AbortController().signal,
      ),
    ).resolves.toEqual({ status: 'RESET_REQUEST_ACCEPTED' });
    expect(f.uncertain).toHaveBeenCalledWith(
      '11111111-1111-4111-8111-111111111111',
    );
    expect(f.issue).toHaveBeenCalledTimes(1);
    expect(f.deliver).toHaveBeenCalledTimes(1);
  });

  it('email suppression accepts without account lookup; trusted IP throttling is explicit', async () => {
    const f = fixture(),
      signal = new AbortController().signal;
    f.admit.mockResolvedValue({
      operationId: '11111111-1111-4111-8111-111111111111',
      decision: 'EMAIL_SUPPRESSED',
    });
    await expect(
      f.adapter.requestReset({ email: 'a@b.invalid' }, signal),
    ).resolves.toEqual({ status: 'RESET_REQUEST_ACCEPTED' });
    f.admit.mockResolvedValue({
      operationId: '11111111-1111-4111-8111-111111111111',
      decision: 'IP_THROTTLED',
    });
    await expect(
      f.adapter.requestReset({ email: 'a@b.invalid' }, signal),
    ).resolves.toEqual({ status: 'IP_RATE_LIMITED' });
    expect(f.reserve).not.toHaveBeenCalled();
    expect(f.issue).not.toHaveBeenCalled();
    expect(f.deliver).not.toHaveBeenCalled();
  });
  it('global dependency failure denies before any account lookup', async () => {
    const f = fixture();
    f.requireAvailable.mockRejectedValue(Error('fixture unavailable'));
    for (const email of ['known@b.invalid', 'missing@b.invalid'])
      await expect(
        f.adapter.requestReset({ email }, new AbortController().signal),
      ).rejects.toThrow();
    expect(f.reserve).not.toHaveBeenCalled();
    expect(f.admit).not.toHaveBeenCalled();
  });
  it('invalid, expired, used and superseded reset proofs share one safe error', async () => {
    const f = fixture();
    f.consume.mockRejectedValue(
      new BadRequestException({ code: 'PASSWORD_RESET_PROOF_INVALID' }),
    );
    await expect(
      f.adapter.confirmReset(
        { token: 'synthetic', newPassword: 'long enough new password' },
        new AbortController().signal,
      ),
    ).resolves.toEqual({ status: 'INVALID_RESET_TOKEN' });
  });
  it('missing v1 issuer denies before rate admission or account lookup', async () => {
    const f = fixture(false);
    await expect(
      f.adapter.requestReset(
        { email: 'a@b.invalid' },
        new AbortController().signal,
      ),
    ).rejects.toThrow();
    expect(f.admit).not.toHaveBeenCalled();
    expect(f.reserve).not.toHaveBeenCalled();
    expect(f.issue).not.toHaveBeenCalled();
  });
});
