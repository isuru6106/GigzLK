import type { PoolConfig } from 'pg';

export function databaseConfig(env: NodeJS.ProcessEnv = process.env): PoolConfig {
  const value = env.MARKETPLACE_DATABASE_URL;
  try {
    if (!value || value.trim() !== value) throw new Error();
    const url = new URL(value);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname ||
        url.pathname.length < 2) throw new Error();
  } catch { throw new Error('MARKETPLACE_DATABASE_URL must identify a PostgreSQL database'); }
  return { connectionString: value, max: 5, connectionTimeoutMillis: 2000,
    query_timeout: 5000, statement_timeout: 4000 };
}

export function runtimeConfig(env: NodeJS.ProcessEnv = process.env) {
  const database = databaseConfig(env);
  const port = env.PORT;
  if (typeof port !== 'string' || !/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535) throw new Error('Invalid Marketplace PORT');
  const host = env.HOST ?? '127.0.0.1';
  if (!['127.0.0.1', '0.0.0.0', '::1'].includes(host)) throw new Error('Invalid Marketplace HOST');
  const businessProfile = env.CORE_SPINE_RUNTIME_PROFILE ?? 'DISABLED';
  if (!['DISABLED', 'REVIEWED_NON_PRODUCTION'].includes(businessProfile) ||
      (env.NODE_ENV === 'production' && businessProfile !== 'DISABLED')) throw new Error('Unapproved Core Spine profile');
  const anonymous = env.MARKETPLACE_ANONYMOUS_JOBS_ENABLED ?? 'false';
  if (!['true','false'].includes(anonymous) || (anonymous==='true' && env.NODE_ENV==='production')) throw new Error('Anonymous jobs require explicit non-production configuration');
  return { anonymousJobs: anonymous==='true', database, port: Number(port), host, businessProfile };
}
