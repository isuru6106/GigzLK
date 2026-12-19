import { Phase3ResetWorker } from './reset-worker';
import { phase3Config } from './phase3-config';
const operationId = '11111111-1111-4111-8111-111111111111',
  work = { callerIssuer: 'urn:test:reset-producer', operationId };
const config = () =>
  phase3Config({
    NODE_ENV: 'test',
    AUTH_PHASE3_PROFILE: 'LOCAL_REVIEWED_V1',
    AUTH_PHASE3_ENABLED: 'true',
    AUTH_PHASE3_RESET_WORKER_ENABLED: 'true',
    AUTH_PHASE3_PUBLIC_ORIGIN: 'https://localhost:18444',
    AUTH_PHASE3_RESET_PATH: '/reviewed-reset-fixture',
    AUTH_PHASE3_VERIFICATION_PATH: '/reviewed-verify-fixture',
    AUTH_PHASE3_POLL_MS: '100',
  });
function fixture() {
  const claim = jest
      .fn()
      .mockResolvedValue({ operationId, email: 'synthetic@example.test' }),
    settle = jest.fn().mockResolvedValue(undefined),
    issue = jest.fn().mockResolvedValue({
      proofId: 'original-proof',
      token: 'gpr1.' + 'A'.repeat(43),
      expiresAt: new Date(Date.now() + 1800000),
    });
  const submit = jest
      .fn()
      .mockResolvedValue({ requestId: operationId, status: 'QUEUED' }),
    lookup = jest
      .fn()
      .mockResolvedValue({ requestId: operationId, status: 'QUEUED' }),
    cancel = jest
      .fn()
      .mockResolvedValue({ requestId: operationId, status: 'CANCELLED' });
  const assertReady = jest.fn(),
    discover = jest.fn().mockResolvedValue([work]),
    proof = jest
      .fn()
      .mockImplementation((action: string) =>
        Promise.resolve({ action, operationId }),
      ),
    issueProof = jest.fn().mockResolvedValue({ action: 'ISSUE', operationId }),
    eligibleAccount = jest.fn().mockResolvedValue('synthetic-account');
  const worker = new Phase3ResetWorker(
    config(),
    { claim, settle },
    { policy: 'PASSWORD_RESET_V1', issue },
    { submit, lookup, cancel },
    { assertReady, discover, proof, issueProof, eligibleAccount },
  );
  return {
    worker,
    claim,
    settle,
    issue,
    submit,
    lookup,
    cancel,
    assertReady,
    discover,
    proof,
    eligibleAccount,
  };
}
function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((r) => {
    release = r;
  });
  return { promise, release };
}
describe('explicit Phase3 reset worker', () => {
  afterEach(() => jest.useRealTimers());
  it('requires receiver/restore readiness; flags cannot start missing integrations', () => {
    const f = fixture();
    f.assertReady.mockImplementation(() => {
      throw Error('Notification receiver unregistered');
    });
    expect(() => f.worker.onModuleInit()).toThrow();
    expect(f.discover).not.toHaveBeenCalled();
  });
  it('claims once with independent proofs, issues once, submits exact HTTPS fragment and settles custody only', async () => {
    const f = fixture();
    await f.worker.tick();
    expect(f.proof).toHaveBeenNthCalledWith(1, 'CLAIM', work);
    expect(f.proof).toHaveBeenNthCalledWith(2, 'SETTLE', work);
    expect(f.claim).toHaveBeenCalledWith(
      { action: 'CLAIM', operationId },
      operationId,
    );
    expect(f.issue).toHaveBeenCalledTimes(1);
    expect(f.submit).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: operationId,
        templateId: 'password-reset-v1',
        resetUrl:
          'https://localhost:18444/reviewed-reset-fixture#gpr1.' +
          'A'.repeat(43),
      }),
    );
    expect(f.settle).toHaveBeenCalledWith(
      { action: 'SETTLE', operationId },
      operationId,
      'DONE',
    );
    await f.worker.onModuleDestroy();
  });
  it('absent accounts do not issue or send; same original record settles without delivery claim', async () => {
    const f = fixture();
    f.eligibleAccount.mockResolvedValue(null);
    await f.worker.tick();
    expect(f.issue).not.toHaveBeenCalled();
    expect(f.submit).not.toHaveBeenCalled();
    expect(f.settle).toHaveBeenCalledWith(
      expect.anything(),
      operationId,
      'DONE',
    );
  });
  it('a missing or already claimed original request cannot manufacture another operation', async () => {
    const f = fixture();
    f.claim.mockResolvedValue(null);
    await f.worker.tick();
    expect(f.issue).not.toHaveBeenCalled();
    expect(f.submit).not.toHaveBeenCalled();
    expect(f.settle).not.toHaveBeenCalled();
  });
  it.each(['issue', 'submit'] as const)(
    'uncertain %s retains original identity and quarantines rotation, with independent lookup/cancel still possible',
    async (stage) => {
      const f = fixture();
      f[stage].mockRejectedValue(Error('uncertain original result'));
      await f.worker.tick();
      expect(f.worker.state().quarantined).toBe(true);
      expect(f.settle).toHaveBeenCalledWith(
        expect.anything(),
        operationId,
        'UNCERTAIN',
      );
      expect(() => f.worker.tick()).toThrow();
      await f.worker.lookup(work);
      await f.worker.cancel(work, 'notification-id');
      expect(f.lookup).toHaveBeenCalledWith(operationId);
      expect(f.cancel).toHaveBeenCalledWith(operationId, 'notification-id');
      expect(f.issue).toHaveBeenCalledTimes(1);
    },
  );
  it('retains capacity while uncertain settlement is withheld; a second tick joins rather than duplicates', async () => {
    const f = fixture(),
      held = deferred();
    f.submit.mockRejectedValue(Error('uncertain delivery'));
    f.settle.mockReturnValue(held.promise);
    const one = f.worker.tick();
    for (let i = 0; i < 20; i++) await Promise.resolve();
    const two = f.worker.tick();
    expect(two).toBe(one);
    expect(f.worker.state().inFlight).toBe(true);
    expect(f.issue).toHaveBeenCalledTimes(1);
    held.release();
    await one;
  });
  it('scheduled readiness revocation quarantines without an uncaught timer error', async () => {
    jest.useFakeTimers();
    const f = fixture();
    f.worker.onModuleInit();
    f.assertReady.mockImplementation(() => {
      throw Error('receiver/restore registration revoked');
    });
    await jest.advanceTimersByTimeAsync(100);
    expect(f.worker.state().quarantined).toBe(true);
    expect(f.discover).not.toHaveBeenCalled();
    await f.worker.onModuleDestroy();
  });
  it('module loop is explicit, bounded and stops on destroy', async () => {
    jest.useFakeTimers();
    const f = fixture();
    f.discover.mockResolvedValue([]);
    f.worker.onModuleInit();
    await jest.advanceTimersByTimeAsync(100);
    expect(f.discover).toHaveBeenCalledTimes(1);
    await f.worker.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(1000);
    expect(f.discover).toHaveBeenCalledTimes(1);
  });
});
