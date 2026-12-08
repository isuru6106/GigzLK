import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { DatabaseService } from '../database.service';
import { AssertionReplayService } from '../service-auth/assertion-replay.service';
import { parseRecoveryConfig } from './recovery-config';
import { RecoveryGrantStore, RecoveryRestoreAuthority } from './recovery-store';
import { RecoveryRuntimeService } from './recovery-runtime.service';
import { RECOVERY_CANCEL_PATH } from './recovery-wire';
import type { RecoveryDeadline } from './recovery-deadline';

describe('recovery deadline and concurrency behavior', () => {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 }),
    id = '11111111-1111-4111-8111-111111111111';
  const config = parseRecoveryConfig({
    restoreEpoch: id,
    registrations: [
      {
        issuer: 'urn:test:worker',
        subject: 'urn:test:worker',
        audience: 'urn:test:auth',
        grantIssuer: 'urn:test:grants',
        method: 'POST',
        path: RECOVERY_CANCEL_PATH,
        action: 'CANCEL_LOGIN',
        scope: 'EXACT_ADMISSION',
        delegation: 'INDEPENDENT_WORKER',
        keys: [
          {
            kid: 'test',
            pem: pair.publicKey
              .export({ format: 'pem', type: 'spki' })
              .toString(),
          },
        ],
      },
    ],
    budgets: {
      bodyBytes: 4096,
      overallMs: 15000,
      maxWaitMs: 500,
      transactionMs: 3000,
      statementMs: 1000,
      lockMs: 500,
      maxInFlight: 1,
      maxGrantAgeMs: 60000,
      fenceGlobal: 100,
      fencePerCaller: 10,
    },
  });
  const body = Buffer.from(
    JSON.stringify({
      grantId: id,
      grantVersion: 1,
      reference: {
        callerIssuer: 'urn:test:bff',
        audience: 'MARKETPLACE',
        contextBinding: 'ctx',
        namespaceId: id,
        epoch: id,
        attemptComponent: id,
      },
    }),
  );
  const consume = jest.fn(),
    read = jest.fn();
  const runtime = (
    restore: RecoveryRestoreAuthority = { assertCurrent() {} },
  ) =>
    new RecoveryRuntimeService(
      {} as DatabaseService,
      { consume } as unknown as AssertionReplayService,
      { value: config },
      { read } as unknown as RecoveryGrantStore,
      restore,
    );
  const token = () => {
    const encode = (value: unknown) =>
        Buffer.from(JSON.stringify(value)).toString('base64url'),
      now = Math.floor(Date.now() / 1000);
    const input =
      encode({
        alg: 'RS256',
        typ: 'gigzlk-service-assertion+jwt',
        kid: 'test',
      }) +
      '.' +
      encode({
        iss: 'urn:test:worker',
        sub: 'urn:test:worker',
        aud: 'urn:test:auth',
        jti: randomUUID().replaceAll('-', ''),
        iat: now,
        exp: now + 30,
      });
    return (
      input +
      '.' +
      sign('sha256', Buffer.from(input), pair.privateKey).toString('base64url')
    );
  };
  const dispatch = (service: RecoveryRuntimeService) =>
    service.execute(
      'POST',
      RECOVERY_CANCEL_PATH,
      ['Authorization', 'Bearer ' + token()],
      body,
    );
  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers();
    consume.mockResolvedValue(undefined);
  });
  afterEach(() => jest.useRealTimers());
  it('holds concurrency until underlying timed-out work settles and never retries', async () => {
    let release!: (value: null) => void;
    read.mockReturnValueOnce(
      new Promise<null>((resolve) => {
        release = resolve;
      }),
    );
    const service = runtime(),
      pending = dispatch(service).catch((error: unknown) => error);
    await jest.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(15000);
    expect(await pending).toMatchObject({
      response: { code: 'AUTH_UNAVAILABLE' },
    });
    await expect(dispatch(service)).rejects.toMatchObject({
      response: { code: 'AUTH_UNAVAILABLE' },
    });
    expect(read).toHaveBeenCalledTimes(1);
    release(null);
    await jest.advanceTimersByTimeAsync(0);
    read.mockResolvedValue(null);
    await expect(dispatch(service)).rejects.toMatchObject({
      response: { code: 'RECOVERY_ACCESS_DENIED' },
    });
    expect(consume).toHaveBeenCalledTimes(2);
  });
  it('times out durable replay without dispatching grant lookup or mutation', async () => {
    consume.mockReturnValue(new Promise(() => undefined));
    const pending = dispatch(runtime()).catch((error: unknown) => error);
    await jest.advanceTimersByTimeAsync(2000);
    expect(await pending).toMatchObject({
      response: { code: 'AUTH_UNAVAILABLE' },
    });
    expect(read).not.toHaveBeenCalled();
    expect(consume).toHaveBeenCalledTimes(1);
  });
  it.each(['resolve', 'reject'])(
    'retains maxInFlight=1 after replay timeout until replay %s settles',
    async (settle) => {
      let resolve!: () => void, reject!: (error: Error) => void;
      consume.mockReturnValueOnce(
        new Promise<void>((yes, no) => {
          resolve = yes;
          reject = no;
        }),
      );
      const service = runtime(),
        pending = dispatch(service).catch((error: unknown) => error);
      await jest.advanceTimersByTimeAsync(2000);
      expect(await pending).toMatchObject({
        response: { code: 'AUTH_UNAVAILABLE' },
      });
      await expect(dispatch(service)).rejects.toMatchObject({
        response: { code: 'AUTH_UNAVAILABLE' },
      });
      await jest.advanceTimersByTimeAsync(15000);
      await expect(dispatch(service)).rejects.toMatchObject({
        response: { code: 'AUTH_UNAVAILABLE' },
      });
      expect(consume).toHaveBeenCalledTimes(1);
      expect(read).not.toHaveBeenCalled();
      if (settle === 'resolve') resolve();
      else reject(new Error('synthetic replay failure'));
      await jest.advanceTimersByTimeAsync(0);
      read.mockResolvedValue(null);
      await expect(dispatch(service)).rejects.toMatchObject({
        response: { code: 'RECOVERY_ACCESS_DENIED' },
      });
      expect(consume).toHaveBeenCalledTimes(2);
      expect(read).toHaveBeenCalledTimes(1);
    },
  );
  it('restore authority remains a distinct mandatory gate before proof admission', async () => {
    await expect(
      dispatch(runtime(new RecoveryRestoreAuthority())),
    ).rejects.toMatchObject({ response: { code: 'AUTH_UNAVAILABLE' } });
    expect(consume).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });
  it('wall-clock rollback cannot extend a pending receiver request', async () => {
    let release!: (value: null) => void;
    read.mockReturnValueOnce(
      new Promise<null>((resolve) => {
        release = resolve;
      }),
    );
    const service = runtime();
    const pending = dispatch(service).catch((error: unknown) => error);
    await jest.advanceTimersByTimeAsync(0);
    jest.setSystemTime(Date.now() - 3600000);
    await jest.advanceTimersByTimeAsync(15000);
    expect(await pending).toMatchObject({
      response: { code: 'AUTH_UNAVAILABLE' },
    });
    const call = read.mock.calls[0] as unknown[];
    const budget = call[2] as RecoveryDeadline;
    expect(() => budget.remainingMs()).toThrow();
    release(null);
    await jest.advanceTimersByTimeAsync(0);
  });
});
