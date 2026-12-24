import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { createLocalNotificationAdmission } from './local-admission';

/** Explicit local authorizer connection, never API/worker login credentials. */
export function openLocalNotificationAdmission(env: NodeJS.ProcessEnv) {
  if (
    env.NOTIFICATION_LOCAL_BINDINGS === undefined ||
    env.NOTIFICATION_LOCAL_BINDINGS === 'false'
  )
    return undefined;
  if (!env.NOTIFICATION_AUTHORITY_DATABASE_URL)
    throw Error('Local Notification authority database required');
  let url: URL;
  try {
    url = new URL(env.NOTIFICATION_AUTHORITY_DATABASE_URL);
  } catch {
    throw Error('Restricted local Notification authority URL required');
  }
  const schema = url.searchParams.get('schema');
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !['127.0.0.1', 'localhost', 'postgres'].includes(url.hostname) ||
    url.pathname !== '/gigzlk_notification_test' ||
    url.username !== 'local_e2e_notification_authority' ||
    url.hash !== '' ||
    [...url.searchParams.keys()].some(
      (key) => !['schema', 'options'].includes(key),
    ) ||
    !schema ||
    !/^mailpit_[0-9a-f]{32}$/.test(schema) ||
    url.searchParams.getAll('schema').length !== 1 ||
    url.searchParams.getAll('options').length !== 1 ||
    url.searchParams.get('options') !== '-c search_path=' + schema
  )
    throw Error('Restricted local Notification authority URL required');
  // Append only our trusted setting after validating the exact search_path.
  url.searchParams.set(
    'options',
    '-c search_path=' + schema + ' -c TimeZone=UTC',
  );
  const database = new PrismaClient({
    adapter: new PrismaPg(
      {
        connectionString: url.href,
        max: 4,
        connectionTimeoutMillis: 1500,
        statement_timeout: 1500,
        query_timeout: 1500,
      },
      { schema },
    ),
  });
  const ports = createLocalNotificationAdmission(env, database);
  return Object.freeze({
    ports,
    async close() {
      await database.$disconnect();
    },
  });
}
