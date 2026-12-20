import { attachLocalAuth } from './app-local-host';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import {
  LocalRestoreControl,
  type LocalProtectedControl,
} from './local-control';
import { phase3Config } from './phase3-config';
import { Phase3AuthModule } from './phase3.module';
import { createLocalPhase3Bindings } from './local-host';
import type { DatabaseService } from '../database.service';
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
describe('local Auth host protected authority', () => {
  let dir: string,
    path: string,
    epoch: string,
    record: LocalProtectedControl,
    control: LocalRestoreControl;
  function publish(r: LocalProtectedControl = record) {
    const payload = Buffer.from(JSON.stringify(r));
    writeFileSync(
      path,
      JSON.stringify({
        payload: payload.toString('base64url'),
        signature: sign('RSA-SHA256', payload, keys.privateKey).toString(
          'base64url',
        ),
      }),
    );
  }
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'auth-local-control-unit-'));
    path = join(dir, 'control.json');
    epoch = randomUUID();
    const now = Date.now();
    record = {
      version: 'GIGZLK_LOCAL_AUTH_CONTROL_V1',
      issuer: 'test-operator',
      audience: 'local-auth',
      epoch,
      revision: 1,
      enabled: true,
      issuedAt: now - 5,
      expiresAt: now + 20000,
      grants: [],
    };
    publish();
    control = new LocalRestoreControl({
      path,
      publicKey: keys.publicKey,
      issuer: record.issuer,
      audience: record.audience,
      epoch,
      revision: 1,
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });
  it('keeps ordinary startup unconfigured and denies flags without bindings', () => {
    expect(
      Phase3AuthModule.forRoot(undefined, phase3Config({})).providers,
    ).toBeUndefined();
    expect(() =>
      Phase3AuthModule.forRoot(
        undefined,
        phase3Config({
          NODE_ENV: 'test',
          AUTH_PHASE3_ENABLED: 'true',
          AUTH_PHASE3_PROFILE: 'LOCAL_REVIEWED_V1',
          AUTH_PHASE3_PUBLIC_ORIGIN: 'https://localhost:18444',
        }),
      ),
    ).toThrow('Explicit Phase3');
    expect(() =>
      phase3Config({ NODE_ENV: 'production', AUTH_PHASE3_ENABLED: 'true' }),
    ).toThrow();
    expect(() =>
      createLocalPhase3Bindings(
        {} as Parameters<typeof createLocalPhase3Bindings>[0],
        phase3Config({}),
      ),
    ).toThrow();
  });
  it('rereads independent signed control and denies revocation immediately', () => {
    expect(() => control.assertRestoreCurrent(epoch)).not.toThrow();
    publish({ ...record, enabled: false });
    expect(() => control.assertRestoreCurrent(epoch)).toThrow();
  });
  it.each([
    'epoch',
    'revision',
    'expired',
    'future',
    'signature',
    'missing',
  ] as const)('denies %s authority without application fallback', (kind) => {
    if (kind === 'epoch') publish({ ...record, epoch: randomUUID() });
    if (kind === 'revision') publish({ ...record, revision: 2 });
    if (kind === 'expired')
      publish({
        ...record,
        issuedAt: Date.now() - 2000,
        expiresAt: Date.now() - 1,
      });
    if (kind === 'future') publish({ ...record, issuedAt: Date.now() + 5000 });
    if (kind === 'signature')
      writeFileSync(
        path,
        JSON.stringify({
          payload: Buffer.from(JSON.stringify(record)).toString('base64url'),
          signature: 'invalid',
        }),
      );
    if (kind === 'missing') rmSync(path);
    expect(() => control.assertRestoreCurrent(epoch)).toThrow();
  });
  it('denies application control mismatch even with a current independent permit', async () => {
    const tx = {
      $queryRaw: jest
        .fn()
        .mockResolvedValue([
          { restoreEpoch: randomUUID(), origin: 'https://localhost:18444' },
        ]),
    };
    await expect(
      control.requireApplicationControl(
        tx as unknown as Parameters<
          LocalRestoreControl['requireApplicationControl']
        >[0],
      ),
    ).rejects.toThrow();
  });
  it.each([
    'valid',
    'future',
    'expired',
    'revoked',
    'epoch',
    'origin',
    'db-future',
    'db-expired',
    'revoke-during-clock',
  ] as const)(
    'orders renewed snapshot before DB time and denies invalid %s state',
    async (kind) => {
      const base = Date.now(),
        events: string[] = [];
      jest.spyOn(Date, 'now').mockReturnValue(base);
      const original = control.read.bind(control);
      let reads = 0;
      jest.spyOn(control, 'read').mockImplementation(() => {
        if (++reads === 2) {
          jest.mocked(Date.now).mockReturnValue(base + 101);
          publish({
            ...record,
            issuedAt: base + 101,
            expiresAt: base + 20000,
            ...(kind === 'future' ? { issuedAt: base + 102 } : {}),
            ...(kind === 'expired'
              ? { issuedAt: base - 1000, expiresAt: base + 100 }
              : {}),
            ...(kind === 'revoked' ? { enabled: false } : {}),
            ...(kind === 'epoch' ? { epoch: randomUUID() } : {}),
          });
          events.push('renewed-snapshot');
        }
        return original();
      });
      const tx = {
        $queryRaw: jest
          .fn()
          .mockImplementation((parts: TemplateStringsArray) => {
            if (parts.join('').includes('AuthPhase3Control'))
              return Promise.resolve([
                {
                  restoreEpoch: epoch,
                  origin:
                    kind === 'origin'
                      ? 'https://wrong.example.test'
                      : 'https://localhost:18444',
                },
              ]);
            events.push('database-clock');
            const stamp =
              kind === 'db-future'
                ? base + 100
                : kind === 'db-expired'
                  ? base + 20000
                  : Date.now();
            if (kind === 'revoke-during-clock')
              publish({ ...record, enabled: false });
            return Promise.resolve([{ now: new Date(stamp) }]);
          }),
      };
      const work = control.requireApplicationControl(
        tx as unknown as Parameters<
          LocalRestoreControl['requireApplicationControl']
        >[0],
      );
      if (kind === 'valid') {
        await expect(work).resolves.toBeUndefined();
        expect(events).toEqual(['renewed-snapshot', 'database-clock']);
      } else await expect(work).rejects.toThrow();
    },
  );
  it('does not merge independent CLAIM, SETTLE and ISSUE identities', () => {
    const work = { callerIssuer: 'bff', operationId: randomUUID() },
      g = {
        id: 'claim',
        version: 1,
        workerIssuer: 'worker',
        action: 'CLAIM' as const,
        ...work,
        accountId: null,
        expiresAt: record.expiresAt,
        revoked: false,
      };
    publish({ ...record, grants: [g] });
    expect(control.grant('CLAIM', 'worker', work).id).toBe('claim');
    expect(() => control.grant('SETTLE', 'worker', work)).toThrow();
    expect(() =>
      control.grant('ISSUE', 'worker', work, randomUUID()),
    ).toThrow();
    publish({ ...record, grants: [{ ...g, revoked: true }] });
    expect(() => control.grant('CLAIM', 'worker', work)).toThrow();
  });
  it('exports every native receiver only through an explicit reviewed composition', async () => {
    const config = phase3Config({
      NODE_ENV: 'test',
      AUTH_PHASE3_ENABLED: 'true',
      AUTH_PHASE3_PROFILE: 'LOCAL_REVIEWED_V1',
      AUTH_PHASE3_PUBLIC_ORIGIN: 'https://localhost:18444',
    });
    const old = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';
    try {
      const options = {
        auth: {
          database: {} as DatabaseService,
          admission: { execute: jest.fn() },
          callerIssuer: 'bff',
          credentials: {} as never,
          keys: {} as never,
          emailVerification: {} as never,
        },
        control: {
          path,
          publicKey: keys.publicKey,
          issuer: record.issuer,
          audience: record.audience,
          epoch,
          revision: 1,
        },
        registrations: [],
        verification: {
          notifications: { submit: jest.fn() },
          requireIssue: () => Promise.resolve(),
        },
        recordReset: {
          rateKeyId: 'rate',
          rateKey: Buffer.alloc(32, 1),
          requestKeyId: 'request',
          requestKey: Buffer.alloc(32, 2),
          assertReady() {},
          trustedClientIp: () => Promise.resolve('192.0.2.1'),
        },
      };
      const bindings = createLocalPhase3Bindings(options, config);
      const fake = options.auth.database as unknown as { client: unknown };
      const tx = {
        $queryRaw: jest
          .fn()
          .mockImplementation((parts: TemplateStringsArray) => {
            const query = parts.join('');
            if (query.includes('AuthAdmissionControl'))
              return Promise.resolve([
                {
                  id: 'admission',
                  enabled: true,
                  epoch,
                  activeHour: BigInt(Math.floor(Date.now() / 3600000)),
                  closedThroughHour: BigInt(-1),
                },
              ]);
            if (query.includes('AuthPhase3Control'))
              return Promise.resolve([
                { restoreEpoch: epoch, origin: config.origin },
              ]);
            return Promise.resolve([{ now: new Date() }]);
          }),
      };
      const query = jest
        .fn()
        .mockResolvedValue([
          { role: 'local_e2e_auth_runtime', privileged: false },
        ]);
      fake.client = {
        $queryRaw: query,
        $transaction: (run: (tx: unknown) => Promise<unknown>) => run(tx),
      };
      const context = { ...options.auth, config };
      const attached = await attachLocalAuth(
        context as unknown as Parameters<typeof attachLocalAuth>[0],
        () => options,
      );
      expect(typeof (attached.ports as { register: unknown }).register).toBe(
        'function',
      );
      query.mockResolvedValue([{ role: 'owner', privileged: true }]);
      await expect(
        attachLocalAuth(
          context as unknown as Parameters<typeof attachLocalAuth>[0],
          () => options,
        ),
      ).rejects.toThrow('Restricted');
      query.mockResolvedValue([
        { role: 'local_e2e_auth_runtime', privileged: false },
      ]);
      tx.$queryRaw.mockResolvedValue([]);
      await expect(
        attachLocalAuth(
          context as unknown as Parameters<typeof attachLocalAuth>[0],
          () => options,
        ),
      ).rejects.toThrow();
      const module = Phase3AuthModule.forRoot(bindings, config),
        port = (module.providers![0] as { useValue: Record<string, unknown> })
          .useValue;
      for (const name of [
        'register',
        'confirmReset',
        'login',
        'session',
        'verifyEmail',
        'requestReset',
      ])
        expect(typeof port[name]).toBe('function');
    } finally {
      if (old === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = old;
    }
  });
});
