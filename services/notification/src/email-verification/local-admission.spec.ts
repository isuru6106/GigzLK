import type { DatabaseService } from '../database.service';
import { createLocalNotificationAdmission } from './local-admission';
import { openLocalNotificationAdmission } from './local-admission-host';
import { NotificationInternalModule } from './notification-internal.module';

// Configuration denial must happen before any database construction. Real
// generated Prisma clients and restricted LOGINs are covered by local-bindings.cjs.
jest.mock('../generated/prisma/client', () => ({
  PrismaClient: class {
    constructor() {
      throw Error('Unexpected database construction');
    }
  },
  Prisma: {},
}));

describe('local admission startup boundaries', () => {
  const database = {} as Pick<DatabaseService, '$transaction'>;
  const env = {
    NODE_ENV: 'test',
    NOTIFICATION_LOCAL_BINDINGS: 'LOCAL_E2E_V1',
    NOTIFICATION_LOCAL_EPOCH: '4ab560bd-1a44-456b-8fad-68ff5870dcf3',
    NOTIFICATION_ACCEPTING_COMPOSITION: 'true',
    NOTIFICATION_INTERNAL_API_ENABLED: 'true',
    NOTIFICATION_RUNTIME_PROFILE: 'REVIEWED_NON_PRODUCTION',
  };
  it('default configuration installs no local adapter', () => {
    expect(createLocalNotificationAdmission({}, database)).toBeUndefined();
    expect(openLocalNotificationAdmission({})).toBeUndefined();
  });
  it('rejects production and incomplete opt-ins before database access', () => {
    for (const patch of [
      { NODE_ENV: 'production' },
      { NOTIFICATION_LOCAL_BINDINGS: 'true' },
      { NOTIFICATION_INTERNAL_API_ENABLED: 'false' },
      { NOTIFICATION_RUNTIME_PROFILE: 'DISABLED' },
      { NOTIFICATION_LOCAL_EPOCH: '' },
    ])
      expect(() =>
        createLocalNotificationAdmission({ ...env, ...patch }, database),
      ).toThrow();
  });
  it('requires a separate restricted authorizer URL and conceals invalid URL input', () => {
    expect(() => openLocalNotificationAdmission(env)).toThrow(
      'database required',
    );
    const secret = 'not-a-url-with-private-data';
    expect(() =>
      openLocalNotificationAdmission({
        ...env,
        NOTIFICATION_AUTHORITY_DATABASE_URL: secret,
      }),
    ).toThrow('Restricted local Notification authority URL required');
    expect(() =>
      openLocalNotificationAdmission({
        ...env,
        NOTIFICATION_AUTHORITY_DATABASE_URL:
          'postgresql://api@localhost/gigzlk_notification_test',
      }),
    ).toThrow('Restricted local Notification authority URL required');
  });
  it('cannot attach local bindings to an unmounted API', () => {
    expect(() =>
      NotificationInternalModule.register({
        ...env,
        NOTIFICATION_INTERNAL_API_ENABLED: 'false',
      }),
    ).toThrow('require Notification API');
  });
});
