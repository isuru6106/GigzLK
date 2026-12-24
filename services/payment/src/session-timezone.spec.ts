import { PrismaPg } from '@prisma/adapter-pg';
import { DatabaseService } from './database.service';

jest.mock('@prisma/adapter-pg', () => ({ PrismaPg: jest.fn() }));
jest.mock('./generated/prisma/client', () => ({ PrismaClient: class {} }));

describe('Payment pool startup options', () => {
  const originalUrl = process.env.DATABASE_URL;
  const originalOptions = process.env.PGOPTIONS;
  afterEach(() => {
    if (originalUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalUrl;
    if (originalOptions === undefined) delete process.env.PGOPTIONS;
    else process.env.PGOPTIONS = originalOptions;
    jest.clearAllMocks();
  });
  function configuredUrl() {
    const config = jest.mocked(PrismaPg).mock.calls[0][0] as {
      connectionString: string;
    };
    return new URL(config.connectionString);
  }
  it('preserves only the effective last URL options, including search_path and settings', () => {
    const url = new URL(
      'postgresql://fixture@localhost/gigzlk_payment_test?schema=payment_fixture',
    );
    url.searchParams.append('options', '-c search_path=shadowed');
    const effective =
      '-c search_path=payment_fixture -c application_name=payment_fixture -c TimeZone=Asia/Colombo';
    url.searchParams.append('options', effective);
    process.env.DATABASE_URL = url.href;
    process.env.PGOPTIONS = '-c search_path=ignored_environment';
    new DatabaseService();
    expect(configuredUrl().searchParams.getAll('options')).toEqual([
      effective + ' -c TimeZone=UTC',
    ]);
    expect(configuredUrl().searchParams.get('schema')).toBe('payment_fixture');
    expect(process.env.DATABASE_URL).toBe(url.href);
  });
  it.each([false, true])(
    'inherits trimmed PGOPTIONS for absent/empty URL options case %#',
    (empty) => {
      const url = new URL('postgresql://fixture@localhost/gigzlk_payment_test');
      if (empty) url.searchParams.set('options', '');
      process.env.PGOPTIONS =
        '  -c search_path=payment_fixture -c TimeZone=Asia/Colombo  ';
      process.env.DATABASE_URL = url.href;
      new DatabaseService();
      expect(configuredUrl().searchParams.get('options')).toBe(
        '-c search_path=payment_fixture -c TimeZone=Asia/Colombo -c TimeZone=UTC',
      );
    },
  );
  it('preserves a single URL option over PGOPTIONS and enforces UTC last', () => {
    const url = new URL('postgresql://fixture@localhost/gigzlk_payment_test');
    url.searchParams.set(
      'options',
      '-c search_path=payment_fixture -c TimeZone=Asia/Colombo',
    );
    process.env.DATABASE_URL = url.href;
    process.env.PGOPTIONS = '-c search_path=ignored_environment';
    new DatabaseService();
    expect(configuredUrl().searchParams.get('options')).toBe(
      '-c search_path=payment_fixture -c TimeZone=Asia/Colombo -c TimeZone=UTC',
    );
  });
});
