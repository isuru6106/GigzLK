import { generateKeyPairSync } from 'node:crypto';
import { parseRecoveryConfig, RecoveryRuntimeConfig } from './recovery-config';
import { RecoveryRestoreAuthority } from './recovery-store';
import { RECOVERY_CANCEL_PATH } from './recovery-wire';
describe('recovery registration and budgets', () => {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const registration = {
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
        pem: pair.publicKey.export({ format: 'pem', type: 'spki' }).toString(),
      },
    ],
  };
  const config = {
    restoreEpoch: '11111111-1111-4111-8111-111111111111',
    registrations: [registration],
    budgets: {
      bodyBytes: 4096,
      overallMs: 15000,
      maxWaitMs: 500,
      transactionMs: 3000,
      statementMs: 1000,
      lockMs: 500,
      maxInFlight: 2,
      maxGrantAgeMs: 60000,
      fenceGlobal: 100,
      fencePerCaller: 10,
    },
  };
  it('validates exact independently scoped registration without activating authority', () => {
    expect(parseRecoveryConfig(config)).toEqual(config);
    expect(Object.isFrozen(parseRecoveryConfig(config).registrations)).toBe(
      true,
    );
    expect(() =>
      new RecoveryRestoreAuthority().assertCurrent(config.restoreEpoch),
    ).toThrow();
  });
  it('defaults disabled without a manifest', () => {
    const old = process.env.AUTH_RECOVERY_REGISTRATIONS_FILE;
    delete process.env.AUTH_RECOVERY_REGISTRATIONS_FILE;
    try {
      expect(new RecoveryRuntimeConfig().value).toBeNull();
    } finally {
      if (old !== undefined) process.env.AUTH_RECOVERY_REGISTRATIONS_FILE = old;
    }
  });
  it.each([
    { method: 'GET' },
    { path: '/internal/v1/auth/login' },
    { action: 'READ_LOGIN_OUTCOME' },
    { scope: 'ANY' },
    { delegation: 'USER' },
    { audience: 'marketplace' },
    { issuer: ' x ' },
    { keys: [] },
  ])('rejects unreviewed registration %p', (change) => {
    expect(() =>
      parseRecoveryConfig({
        ...config,
        registrations: [{ ...registration, ...change }],
      }),
    ).toThrow('Invalid Auth recovery runtime configuration.');
  });
  it('rejects duplicate/ambiguous issuers', () =>
    expect(() =>
      parseRecoveryConfig({
        ...config,
        registrations: [registration, registration],
      }),
    ).toThrow());
  it.each([
    { overallMs: 1000 },
    { transactionMs: 1000 },
    { statementMs: 500 },
    { maxInFlight: 65 },
    { fencePerCaller: 101 },
    { bodyBytes: 4097 },
    { lockMs: 0 },
  ])('rejects invalid nested budgets %p', (change) => {
    expect(() =>
      parseRecoveryConfig({
        ...config,
        budgets: { ...config.budgets, ...change },
      }),
    ).toThrow();
  });
});
