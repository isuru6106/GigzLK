import { createNativeBrowserAccounts } from './browser-account-adapter';

describe('native browser account adapter', () => {
  function fixture() {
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
    const reserve = jest
      .fn()
      .mockResolvedValue({ proof: { scope: 'original' }, status: 'NEW' });
    const deliver = jest.fn().mockResolvedValue(undefined);
    const adapter = createNativeBrowserAccounts({
      registration: { register },
      verification: { verify },
      reset: { issue, consume },
      resetRequest: { reserve, deliver },
      resetConsumptionProof: () =>
        Promise.resolve({ scope: 'independent-reset-consumer' }),
    });
    return { adapter, register, verify, issue, consume, reserve, deliver };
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
  it('delivery uncertainty is not success and never retries issuance', async () => {
    const f = fixture();
    f.deliver.mockRejectedValue(Error('unavailable'));
    await expect(
      f.adapter.requestReset(
        { email: 'a@b.invalid' },
        new AbortController().signal,
      ),
    ).rejects.toThrow();
    expect(f.issue).toHaveBeenCalledTimes(1);
    expect(f.deliver).toHaveBeenCalledTimes(1);
  });
});
