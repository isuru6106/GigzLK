import { runtimeBoundary } from './runtime-boundary';
describe('notification reviewed runtime boundary', () => {
  const previous = process.env.NODE_ENV;
  afterEach(() => {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  });
  it('defaults to no accepting authority, including when production is otherwise configured', () => {
    expect(runtimeBoundary({ NODE_ENV: 'production' }).profile).toBe(
      'DISABLED',
    );
    expect(runtimeBoundary({}).acceptingAuthorityInstalled).toBe(false);
  });
  it.each(['production', '', 'staging'])(
    'rejects non-production activation in %s',
    (NODE_ENV) => {
      expect(() =>
        runtimeBoundary({
          NOTIFICATION_RUNTIME_PROFILE: 'REVIEWED_NON_PRODUCTION',
          NODE_ENV,
        }),
      ).toThrow();
    },
  );
  it('rejects unknown profiles and cannot bypass actual process production', () => {
    expect(() =>
      runtimeBoundary({
        NOTIFICATION_RUNTIME_PROFILE: 'enabled',
        NODE_ENV: 'test',
      }),
    ).toThrow();
    process.env.NODE_ENV = 'production';
    expect(() =>
      runtimeBoundary({
        NOTIFICATION_RUNTIME_PROFILE: 'REVIEWED_NON_PRODUCTION',
        NODE_ENV: 'test',
      }),
    ).toThrow();
  });
  it('profile selection never invents the missing receiver contracts or grants', () => {
    const result = runtimeBoundary({
      NOTIFICATION_RUNTIME_PROFILE: 'REVIEWED_NON_PRODUCTION',
      NODE_ENV: 'test',
    });
    expect(result.acceptingAuthorityInstalled).toBe(false);
    expect(result.unresolvedContracts.length).toBeGreaterThan(0);
  });
});
