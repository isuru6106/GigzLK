import { PrismaPg } from '@prisma/adapter-pg';
import { DatabaseService } from './database.service';
import { openLocalNotificationAdmission } from './email-verification/local-admission-host';

jest.mock('@prisma/adapter-pg', () => ({ PrismaPg: jest.fn() }));
jest.mock('./generated/prisma/client', () => ({
  PrismaClient: class {
    $disconnect() {
      return Promise.resolve();
    }
  },
}));

describe('Notification connection startup timezone', () => {
  const originalUrl = process.env.DATABASE_URL;
  const originalOptions = process.env.PGOPTIONS;
  const schema = 'mailpit_' + 'a'.repeat(32);
  const url = new URL(
    'postgresql://local_e2e_notification_authority@127.0.0.1/gigzlk_notification_test',
  );
  url.searchParams.set('schema', schema);
  url.searchParams.set('options', '-c search_path=' + schema);
  const env = {
    NODE_ENV: 'test',
    NOTIFICATION_LOCAL_BINDINGS: 'LOCAL_E2E_V1',
    NOTIFICATION_LOCAL_EPOCH: '4ab560bd-1a44-456b-8fad-68ff5870dcf3',
    NOTIFICATION_ACCEPTING_COMPOSITION: 'true',
    NOTIFICATION_INTERNAL_API_ENABLED: 'true',
    NOTIFICATION_RUNTIME_PROFILE: 'REVIEWED_NON_PRODUCTION',
  };
  afterEach(() => {
    if (originalUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalUrl;
    if (originalOptions === undefined) delete process.env.PGOPTIONS;
    else process.env.PGOPTIONS = originalOptions;
    jest.clearAllMocks();
  });
  function adapterUrl() {
    const config = jest.mocked(PrismaPg).mock.calls[0][0] as {
      connectionString: string;
    };
    return new URL(config.connectionString);
  }
  it('sets UTC in startup options without dropping existing schema/search_path options', () => {
    process.env.PGOPTIONS = '-c search_path=ignored_environment';
    const input = new URL(url);
    input.searchParams.set(
      'options',
      '-c search_path=' + schema + ' -c TimeZone=Asia/Colombo',
    );
    process.env.DATABASE_URL = input.href;
    new DatabaseService();
    expect(adapterUrl().searchParams.get('options')).toBe(
      '-c search_path=' + schema + ' -c TimeZone=Asia/Colombo -c TimeZone=UTC',
    );
    expect(adapterUrl().searchParams.get('schema')).toBe(schema);
    expect(process.env.DATABASE_URL).toBe(input.href);
  });
  it('preserves the last duplicate URL options and discards only the shadowed value', () => {
    const input = new URL(url);
    input.searchParams.set('options', '-c search_path=shadowed');
    const effective =
      '-c search_path=' +
      schema +
      ' -c application_name=notification_fixture -c TimeZone=Asia/Colombo';
    input.searchParams.append('options', effective);
    process.env.DATABASE_URL = input.href;
    process.env.PGOPTIONS = '-c search_path=ignored_environment';
    new DatabaseService();
    expect(adapterUrl().searchParams.getAll('options')).toEqual([
      effective + ' -c TimeZone=UTC',
    ]);
    expect(adapterUrl().searchParams.get('schema')).toBe(schema);
  });
  it.each([false, true])(
    'preserves trimmed PGOPTIONS for absent/empty URL options case %#',
    (empty) => {
      const input = new URL(url);
      if (empty) input.searchParams.set('options', '');
      else input.searchParams.delete('options');
      const effective =
        '-c search_path=' + schema + ' -c TimeZone=Asia/Colombo';
      process.env.PGOPTIONS = '  ' + effective + '  ';
      process.env.DATABASE_URL = input.href;
      new DatabaseService();
      expect(adapterUrl().searchParams.get('options')).toBe(
        effective + ' -c TimeZone=UTC',
      );
      expect(process.env.PGOPTIONS).toBe('  ' + effective + '  ');
    },
  );
  it('adds UTC only after exact authorizer search_path validation', async () => {
    const host = openLocalNotificationAdmission({
      ...env,
      NOTIFICATION_AUTHORITY_DATABASE_URL: url.href,
    });
    expect(adapterUrl().searchParams.get('options')).toBe(
      '-c search_path=' + schema + ' -c TimeZone=UTC',
    );
    expect(adapterUrl().searchParams.get('schema')).toBe(schema);
    await host?.close();
  });
  it.each([
    '-c search_path=public',
    '-c search_path=' + schema + ' -c TimeZone=UTC',
    '-c search_path=' + schema + ',public',
  ])('rejects unapproved authorizer options case %#', (options) => {
    const input = new URL(url);
    input.searchParams.set('options', options);
    expect(() =>
      openLocalNotificationAdmission({
        ...env,
        NOTIFICATION_AUTHORITY_DATABASE_URL: input.href,
      }),
    ).toThrow('Restricted local Notification authority URL required');
    expect(PrismaPg).not.toHaveBeenCalled();
  });
  it('rejects duplicated options rather than merging caller input', () => {
    const input = new URL(url);
    input.searchParams.append('options', '-c TimeZone=UTC');
    expect(() =>
      openLocalNotificationAdmission({
        ...env,
        NOTIFICATION_AUTHORITY_DATABASE_URL: input.href,
      }),
    ).toThrow('Restricted local Notification authority URL required');
    expect(PrismaPg).not.toHaveBeenCalled();
  });
});
