import { resolve } from 'node:path';
import { AppModule } from '../app.module';
import 'reflect-metadata';
import { localAuthProviders } from './app-local-host';
import { phase3Config } from './phase3-config';
import { createVerificationRegistration } from './verification-registration';
import type { DatabaseService } from '../database.service';
import type {
  PayloadAuthorityService,
  PayloadEvidence,
} from './payload-authority.service';
import { randomUUID } from 'node:crypto';
describe('AppModule local attachment and verification registration', () => {
  it('ordinary AppModule does not install accepting ports', () => {
    expect(localAuthProviders(phase3Config({}))).toEqual([]);
    expect(Reflect.getMetadata('imports', AppModule)).toEqual([]);
  });
  it('requires a local host module only after explicit reviewed opt-in', () => {
    const cfg = phase3Config({
      NODE_ENV: 'test',
      AUTH_PHASE3_ENABLED: 'true',
      AUTH_PHASE3_PROFILE: 'LOCAL_REVIEWED_V1',
      AUTH_PHASE3_PUBLIC_ORIGIN: 'https://localhost:18444',
    });
    const old = process.env.AUTH_PHASE3_HOST_MODULE;
    delete process.env.AUTH_PHASE3_HOST_MODULE;
    try {
      expect(() => localAuthProviders(cfg)).toThrow('Explicit absolute');
      process.env.AUTH_PHASE3_HOST_MODULE = 'operator/local-host.js';
      expect(() => localAuthProviders(cfg)).toThrow('Explicit absolute');
      process.env.AUTH_PHASE3_HOST_MODULE = resolve(
        'operator',
        'local-host.js',
      );
      const providers = localAuthProviders(cfg);
      expect(providers).toHaveLength(3);
      const worker = {
        onModuleInit: jest.fn(),
        onModuleDestroy: jest.fn().mockResolvedValue(undefined),
      };
      const provider = providers[2] as {
        useFactory: (input: unknown) => {
          onModuleInit(): void;
          onModuleDestroy(): Promise<void>;
        };
      };
      const lifecycle = provider.useFactory({ bindings: { worker } });
      lifecycle.onModuleInit();
      expect(worker.onModuleInit).toHaveBeenCalledTimes(1);
      void lifecycle.onModuleDestroy();
      expect(worker.onModuleDestroy).toHaveBeenCalledTimes(1);
    } finally {
      if (old === undefined) delete process.env.AUTH_PHASE3_HOST_MODULE;
      else process.env.AUTH_PHASE3_HOST_MODULE = old;
    }
  });
  function fixture() {
    const account = {
        id: randomUUID(),
        status: 'PENDING_VERIFICATION' as const,
      },
      events: string[] = [],
      tokenCreate = jest.fn().mockImplementation(() => {
        events.push('token');
        return Promise.resolve({});
      });
    const tx = {
      account: { create: jest.fn().mockResolvedValue(account) },
      emailVerificationToken: { create: tokenCreate },
      $queryRaw: jest.fn().mockImplementation(() =>
        Promise.resolve([
          {
            id: 'admission',
            enabled: true,
            expiresAt: new Date(Date.now() + 1800000),
            now: new Date(),
            activeHour: BigInt(Math.floor(Date.now() / 3600000)),
            closedThroughHour: BigInt(-1),
          },
        ]),
      ),
      $executeRaw: jest.fn().mockResolvedValue(0),
    };
    const database = {
      client: {
        $transaction: jest
          .fn()
          .mockImplementation(async (run: (t: unknown) => Promise<unknown>) => {
            const result = await run(tx);
            events.push('commit');
            return result;
          }),
      },
    } as unknown as DatabaseService;
    const authority = {
      requireCurrent: jest.fn().mockResolvedValue(undefined),
      revalidate: jest.fn().mockResolvedValue(undefined),
    } as unknown as PayloadAuthorityService;
    const notifications = {
        submit: jest.fn().mockImplementation(() => {
          events.push('submit');
          return Promise.resolve({});
        }),
      },
      requireIssue = jest.fn().mockResolvedValue(undefined);
    const e = {
      proof: {
        action: 'REGISTER',
        stage: 'PAYLOAD',
        operationId: randomUUID(),
      },
    } as PayloadEvidence;
    const run = createVerificationRegistration(database, authority, {
      notifications,
      requireIssue,
    });
    return {
      run,
      e,
      notifications,
      requireIssue,
      tokenCreate,
      events,
      account,
      tx,
    };
  }
  it('dispatches only after account/token commit, with one raw fragment and no raw token in storage', async () => {
    const f = fixture();
    expect(
      await f.run(
        {
          email: 'synthetic@example.test',
          password: 'Synthetic password for tests 123!',
        },
        f.e,
      ),
    ).toEqual(f.account);
    expect(f.events).toEqual(['token', 'commit', 'submit']);
    expect(f.requireIssue).toHaveBeenCalledTimes(2);
    const calls = f.notifications.submit.mock.calls as unknown as [unknown][];
    const payload = calls[0][0] as {
      verificationUrl: string;
      requestId: string;
      templateId: string;
    };
    expect(
      payload.verificationUrl.startsWith(
        'https://localhost:18444/verify-email#token=',
      ),
    ).toBe(true);
    expect(
      new URLSearchParams(new URL(payload.verificationUrl).hash.slice(1)).get(
        'token',
      )!,
    ).toMatch(/^[0-9a-f]{64}$/);
    expect(payload.requestId).toBe(f.e.proof.operationId);
    expect(payload.templateId).toBe('email-verification-v1');
    const stored = JSON.stringify(f.tokenCreate.mock.calls);
    expect(stored).not.toContain(
      new URLSearchParams(new URL(payload.verificationUrl).hash.slice(1)).get(
        'token',
      )!,
    );
  });
  it('does not dispatch if independent issuance is denied', async () => {
    const f = fixture();
    f.requireIssue.mockRejectedValue(new Error('denied'));
    await expect(
      f.run(
        {
          email: 'synthetic@example.test',
          password: 'Synthetic password for tests 123!',
        },
        f.e,
      ),
    ).rejects.toThrow();
    expect(f.notifications.submit).not.toHaveBeenCalled();
  });
  it('does not reissue after Notification uncertainty', async () => {
    const f = fixture();
    f.notifications.submit.mockRejectedValue(new Error('uncertain'));
    await expect(
      f.run(
        {
          email: 'synthetic@example.test',
          password: 'Synthetic password for tests 123!',
        },
        f.e,
      ),
    ).rejects.toThrow();
    expect(f.tokenCreate).toHaveBeenCalledTimes(1);
    expect(f.notifications.submit).toHaveBeenCalledTimes(1);
  });
});
