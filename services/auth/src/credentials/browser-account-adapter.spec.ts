import { BadRequestException } from '@nestjs/common';
import {
  createNativeBrowserAccounts,
  processBrowserResetRequest,
} from './browser-account-adapter';
const operationId = '11111111-1111-4111-8111-111111111111';
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
function fixture(v1Issuer = true) {
  const register = jest.fn().mockResolvedValue({ id: 'private-account' }),
    verify = jest.fn().mockResolvedValue({ status: 'VERIFIED' });
  const issued = {
      proofId: 'private-proof',
      token: 'private-token',
      expiresAt: new Date(),
    },
    issue = jest.fn().mockResolvedValue(issued),
    consume = jest.fn().mockResolvedValue({ status: 'PASSWORD_RESET' });
  const requests = new Map<
    string,
    Readonly<{ operationId: string; email: string }>
  >();
  const record = jest
    .fn()
    .mockImplementation(
      (input: Readonly<{ operationId: string; email: string }>) => {
        requests.set(input.operationId, Object.freeze({ ...input }));
        return Promise.resolve({
          operationId: input.operationId,
          status: 'REQUEST_RECORDED',
        });
      },
    );
  const admit = jest
      .fn()
      .mockResolvedValue({ operationId, decision: 'ISSUE_ALLOWED' }),
    requireAvailable = jest.fn().mockResolvedValue(undefined);
  const reserve = jest
    .fn()
    .mockImplementation((id: string, email: string) =>
      Promise.resolve(
        email.startsWith('absent')
          ? null
          : { operationId: id, proof: { scope: 'original' }, status: 'NEW' },
      ),
    );
  const requireCurrent = jest.fn().mockResolvedValue(undefined),
    deliver = jest.fn().mockResolvedValue(undefined),
    complete = jest.fn().mockResolvedValue(undefined),
    uncertain = jest.fn().mockResolvedValue(undefined);
  const adapter = createNativeBrowserAccounts({
    registration: { register },
    verification: { verify },
    reset: { consume },
    browserResetIssuer: v1Issuer
      ? { policy: 'PASSWORD_RESET_V1', issue }
      : undefined,
    resetRequest: { record, requireAvailable },
    resetRate: { admit },
    resetRateProof: () => Promise.resolve({ original: true }),
    resetConsumptionProof: () =>
      Promise.resolve({ scope: 'independent-reset-consumer' }),
  });
  const process = (email: string, signal = new AbortController().signal) =>
    processBrowserResetRequest(
      { operationId, email },
      {
        issuer: { policy: 'PASSWORD_RESET_V1', issue },
        authority: { requireCurrent, reserve, deliver, complete, uncertain },
      },
      signal,
    );
  return {
    adapter,
    requests,
    record,
    admit,
    requireAvailable,
    reserve,
    issue,
    issued,
    deliver,
    complete,
    uncertain,
    process,
    consume,
  };
}
describe('native browser account adapter', () => {
  afterEach(() => jest.useRealTimers());
  it('returns only browser-safe account results and durably records before acceptance', async () => {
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
      f.adapter.requestReset({ email: 'known@b.invalid' }, signal),
    ).resolves.toEqual({ status: 'RESET_REQUEST_ACCEPTED' });
    expect(f.requests.get(operationId)?.email).toBe('known@b.invalid');
    for (const fn of [f.reserve, f.issue, f.deliver, f.uncertain])
      expect(fn).not.toHaveBeenCalled();
    await expect(
      f.adapter.confirmReset(
        { token: 'original-token', newPassword: 'long enough new password' },
        signal,
      ),
    ).resolves.toEqual({ status: 'PASSWORD_RESET' });
  });
  it.each(['known', 'absent'])(
    'waits for confirmed durable record, never fabricates acceptance (%s)',
    async (kind) => {
      const f = fixture(),
        held = deferred<{ operationId: string; status: 'REQUEST_RECORDED' }>();
      f.record.mockReturnValue(held.promise);
      let settled = false;
      const result = f.adapter
        .requestReset(
          { email: kind + '@b.invalid' },
          new AbortController().signal,
        )
        .then((v) => {
          settled = true;
          return v;
        });
      for (let i = 0; i < 20; i++) await Promise.resolve();
      expect(settled).toBe(false);
      expect(f.reserve).not.toHaveBeenCalled();
      held.resolve({ operationId, status: 'REQUEST_RECORDED' });
      await expect(result).resolves.toEqual({
        status: 'RESET_REQUEST_ACCEPTED',
      });
    },
  );
  it.each(['known', 'absent'])(
    'durable record failure is uniform and cannot claim success (%s)',
    async (kind) => {
      const f = fixture();
      f.record.mockRejectedValue(Error('unconfirmed commit'));
      await expect(
        f.adapter.requestReset(
          { email: kind + '@b.invalid' },
          new AbortController().signal,
        ),
      ).rejects.toThrow();
      expect(f.reserve).not.toHaveBeenCalled();
    },
  );
  for (const kind of ['known', 'absent'])
    for (const stage of ['reserve', 'issue', 'deliver', 'uncertain'] as const)
      it(
        'prompt acceptance independent of ' + stage + ' settlement for ' + kind,
        async () => {
          jest.useFakeTimers({ now: 2000000000000 });
          const f = fixture(),
            held = deferred<unknown>();
          f[stage].mockReturnValue(held.promise);
          if (stage === 'uncertain') {
            f.issue.mockRejectedValue(Error('uncertain issuance'));
            f.complete.mockRejectedValue(Error('uncertain completion'));
          }
          const email = kind + '@b.invalid',
            browser = new AbortController(),
            start = Date.now();
          const response = await f.adapter.requestReset(
            { email },
            browser.signal,
          );
          expect(Date.now()).toBe(start);
          expect(response).toEqual({ status: 'RESET_REQUEST_ACCEPTED' });
          expect(f.requests.has(operationId)).toBe(true);
          expect(f.reserve).not.toHaveBeenCalled();
          // Simulate an independently claimed worker after browser acknowledgement.
          browser.abort();
          const work = f.process(email);
          await jest.advanceTimersByTimeAsync(6000);
          expect(response).toEqual({ status: 'RESET_REQUEST_ACCEPTED' });
          expect(f.requests.has(operationId)).toBe(true);
          held.resolve(
            stage === 'issue'
              ? f.issued
              : stage === 'reserve'
                ? null
                : undefined,
          );
          await work;
        },
      );
  it('retained issuance is reconciled, never issued or delivered again', async () => {
    const f = fixture();
    f.reserve.mockResolvedValue({ operationId, status: 'EXISTING', proof: {} });
    await f.process('known@b.invalid');
    expect(f.issue).not.toHaveBeenCalled();
    expect(f.deliver).not.toHaveBeenCalled();
    expect(f.uncertain).toHaveBeenCalledWith(operationId);
  });
  it('suppression still records a request; only trusted-IP exhaustion returns rate limiting', async () => {
    const f = fixture(),
      signal = new AbortController().signal;
    f.admit.mockResolvedValue({ operationId, decision: 'EMAIL_SUPPRESSED' });
    await expect(
      f.adapter.requestReset({ email: 'a@b.invalid' }, signal),
    ).resolves.toEqual({ status: 'RESET_REQUEST_ACCEPTED' });
    expect(f.record).toHaveBeenCalledTimes(1);
    f.admit.mockResolvedValue({ operationId, decision: 'IP_THROTTLED' });
    await expect(
      f.adapter.requestReset({ email: 'a@b.invalid' }, signal),
    ).resolves.toEqual({ status: 'IP_RATE_LIMITED' });
    expect(f.record).toHaveBeenCalledTimes(1);
    expect(f.reserve).not.toHaveBeenCalled();
  });
  it('global readiness and missing v1 issuer deny before account lookup', async () => {
    const f = fixture();
    f.requireAvailable.mockRejectedValue(Error('unavailable'));
    for (const email of ['known@b.invalid', 'absent@b.invalid'])
      await expect(
        f.adapter.requestReset({ email }, new AbortController().signal),
      ).rejects.toThrow();
    expect(f.admit).not.toHaveBeenCalled();
    expect(f.record).not.toHaveBeenCalled();
    const missing = fixture(false);
    await expect(
      missing.adapter.requestReset(
        { email: 'a@b.invalid' },
        new AbortController().signal,
      ),
    ).rejects.toThrow();
    expect(missing.admit).not.toHaveBeenCalled();
  });
  it('uniform invalid reset proof mapping', async () => {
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
});
