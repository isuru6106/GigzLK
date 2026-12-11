// Creates its own loopback cluster. Never consumes DATABASE_URL/PG* connection settings.
import EmbeddedPostgres from 'embedded-postgres';
import { Pool } from 'pg';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { prepareDomain, migrateDomain } from './domain-setup.mjs';
import { preparePersistence } from './persistence-setup.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const directory = await mkdtemp(join(tmpdir(), 'gigzlk-jnp-cancel-01-'));
const nonce = randomBytes(8).toString('hex');
await writeFile(join(directory, 'experiment.json'), JSON.stringify({ experiment: 'JNP-CANCEL-01', nonce }), { flag: 'wx' });
const reservation = createServer();
await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
const port = reservation.address().port;
await new Promise(resolve => reservation.close(resolve));
const bootstrapPassword = randomBytes(32).toString('hex');
const cluster = new EmbeddedPostgres({ databaseDir: join(directory, 'application-pg'), port,
  user: 'jnp_cluster_bootstrap', password: bootstrapPassword, authMethod: 'scram-sha-256',
  persistent: true, createPostgresUser: false, autoRehydrateSymlinks: true,
  postgresFlags: ['-h', '127.0.0.1', '-c', 'max_connections=30'], onLog() {}, onError() {} });
const roles = ['jnp_provisioning', 'jnp_migration_owner', 'bff_joint_runtime', 'auth_runtime', 'auth_revoker'];
if (process.argv.includes('--combined')) roles.push('jnp_fence_writer','jnp_fence_worker','jnp_fence_operator','marketplace_joint_runtime','bff_jnp_reader');
const passwords = Object.fromEntries(roles.map(role => [role, randomBytes(32).toString('hex')]));
const databases = { auth: 'jnp_auth_' + nonce, bff: 'jnp_bff_' + nonce };
const options = (user, database) => ({ host: '127.0.0.1', port, user, database,
  password: user === 'jnp_cluster_bootstrap' ? bootstrapPassword : passwords[user],
  max: 1, connectionTimeoutMillis: 1000, query_timeout: 3000, application_name: 'JNP-CANCEL-01' });
let started = false, stage = 'initialize';
const setupPools = [];
try {
  await cluster.initialise(); await cluster.start(); started = true; stage = 'owned provisioning';
  const bootstrap = new Pool(options('jnp_cluster_bootstrap', 'postgres')); setupPools.push(bootstrap);
  // Identifiers are fixed allowlisted strings; passwords are generated hex, never logged.
  for (const role of roles) await bootstrap.query(`CREATE ROLE ${role} LOGIN PASSWORD '${passwords[role]}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`);
  for (const database of Object.values(databases)) {
    await bootstrap.query(`CREATE DATABASE ${database} OWNER jnp_migration_owner`);
    await bootstrap.query(`REVOKE ALL ON DATABASE ${database} FROM PUBLIC`);
    await bootstrap.query(`GRANT CONNECT ON DATABASE ${database} TO jnp_migration_owner`);
  }
  await bootstrap.query(`GRANT CONNECT ON DATABASE ${databases.auth} TO auth_runtime, auth_revoker, jnp_provisioning`);
  await bootstrap.query(`GRANT CONNECT ON DATABASE ${databases.bff} TO bff_joint_runtime`);
  if (process.argv.includes('--combined')) await bootstrap.query(`GRANT CONNECT ON DATABASE ${databases.bff} TO bff_jnp_reader`);
  const auth = new Pool(options('jnp_migration_owner', databases.auth)); setupPools.push(auth);
  if (process.argv.includes('--combined')) {
    stage = 'Auth migrations in empty owned database';
    await migrateDomain({ options, database: databases.auth });
  }
  stage = 'owned fixture schema';
  await auth.query(`REVOKE ALL ON SCHEMA public FROM PUBLIC; GRANT USAGE ON SCHEMA public TO auth_runtime,auth_revoker,jnp_provisioning;
    CREATE TABLE jnp_fixture_operations(id TEXT PRIMARY KEY, value INTEGER NOT NULL);
    CREATE TABLE jnp_fixture_grants(id TEXT PRIMARY KEY, revoked_at TIMESTAMPTZ);
    GRANT SELECT,INSERT,UPDATE ON jnp_fixture_operations TO auth_runtime;
    GRANT SELECT,UPDATE(id) ON jnp_fixture_grants TO auth_runtime;
    GRANT SELECT,UPDATE(revoked_at) ON jnp_fixture_grants TO auth_revoker;
    GRANT INSERT(id) ON jnp_fixture_grants TO jnp_provisioning;`);
  const bff = new Pool(options('jnp_migration_owner', databases.bff)); setupPools.push(bff);
  await bff.query('REVOKE ALL ON SCHEMA public FROM PUBLIC; GRANT USAGE ON SCHEMA public TO bff_joint_runtime');
  await bff.query(await readFile(new URL('../../../../apps/marketplace/server/auth/admission-custody.sql', import.meta.url), 'utf8'));
  await bff.query("INSERT INTO bff_admission_control VALUES(1,'bff-epoch1',true,100)"); // Newly owned fixture only.
  await bff.query(`GRANT SELECT,UPDATE(max_records) ON bff_admission_control TO bff_joint_runtime;
    GRANT SELECT ON bff_admission_custody TO bff_joint_runtime;
    GRANT INSERT(caller_issuer,context_binding,binding,job_id) ON bff_admission_custody TO bff_joint_runtime;
    GRANT UPDATE(admission,lease_fence,lease_until,custody_ciphertext,disabled_at,deleted_at,recovery_pending,completed_at,auth_status) ON bff_admission_custody TO bff_joint_runtime;
    CREATE TABLE jnp_fixture_operations(id TEXT PRIMARY KEY,value INTEGER NOT NULL);
    GRANT SELECT,INSERT,UPDATE ON jnp_fixture_operations TO bff_joint_runtime;`);
  stage = 'owned domain fixture';
  const domain = process.argv.includes('--combined') ? await prepareDomain({ auth }) : null;
  stage = 'owned independent fence and TLS fixture';
  const persistence = process.argv.includes('--combined') ? await preparePersistence({ bootstrap, auth, bff, options, nonce, directory }) : null;
  if (persistence) {
    // Existing Marketplace regression contract requires this fixed DB name;
    // it exists ONLY inside this new marker-owned random-port cluster.
    await bootstrap.query("CREATE DATABASE gigzlk_marketplace_test OWNER jnp_migration_owner TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C'");
    await bootstrap.query('REVOKE ALL ON DATABASE gigzlk_marketplace_test FROM PUBLIC');
  }
  // Close provisioning/migration connections before runtime tests. They never
  // become members of runtime pools or reach the child as credentials.
  for (const pool of setupPools) await pool.end(); setupPools.length = 0;
  stage = 'restricted LOGIN verification';
  const childConfiguration = { nonce, directory, auth: options('auth_runtime', databases.auth),
    bff: options('bff_joint_runtime', databases.bff), revoker: options('auth_revoker', databases.auth),
    provisioner: options('jnp_provisioning', databases.auth), bffReceiptReader: process.argv.includes('--combined') ? options('bff_jnp_reader', databases.bff) : null,
    combined: process.argv.includes('--dependencies'), domain, persistence };
  const env = { ...process.env, JNP_DISPOSABLE_CONFIG: JSON.stringify(childConfiguration) };
  for (const key of ['DATABASE_URL', 'AUTH_RECOVERY_REGISTRATIONS_FILE', 'PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE']) delete env[key];
  if (persistence) { env.NODE_EXTRA_CA_CERTS = join(directory, 'ca.crt'); env.NODE_USE_ENV_PROXY = '0'; env.NO_PROXY = 'localhost,127.0.0.1'; }
  const child = spawn(process.execPath, ['--conditions=react-server', '--test', '--test-concurrency=1', '--test-timeout=60000', 'test/postgres.integration.ts'],
    { cwd: root, env, windowsHide: true, stdio: 'inherit' });
  process.exitCode = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', code => resolve(code ?? 1)); });
  if (domain && process.exitCode === 0) {
    stage = 'combined BFF Auth fence verification';
    const joint = spawn(process.execPath, ['--conditions=react-server', '--test', '--test-concurrency=1', '--test-timeout=60000', 'test/combined.integration.mjs'],
      { cwd: root, env, windowsHide: true, stdio: 'inherit' });
    process.exitCode = await new Promise((resolve, reject) => { joint.once('error', reject); joint.once('exit', code => resolve(code ?? 1)); });
  }
  if (persistence && process.argv.includes('--persistence') && process.exitCode === 0) {
    stage = 'durable persistence and real transport verification';
    const durable = spawn(process.execPath, ['--conditions=react-server','--test','--test-concurrency=1','--test-timeout=60000','test/persistence.integration.ts'],
      { cwd: root, env, windowsHide: true, stdio: 'inherit' });
    process.exitCode = await new Promise((resolve, reject) => { durable.once('error', reject); durable.once('exit', code => resolve(code ?? 1)); });
    if (process.exitCode === 0) {
      const listing = spawn(process.execPath, ['--conditions=react-server','--test','--test-concurrency=1','--test-timeout=60000','test/listing-joint.integration.ts'], { cwd: root, env, windowsHide: true, stdio: 'inherit' });
      process.exitCode = await new Promise((resolve, reject) => { listing.once('error', reject); listing.once('exit', code => resolve(code ?? 1)); });
      if (process.exitCode === 0) {
        const address = new URL('postgresql://127.0.0.1:' + port + '/gigzlk_marketplace_test');
        address.username = 'jnp_migration_owner'; address.password = passwords.jnp_migration_owner;
        const market = spawn(process.execPath, ['--test','--test-concurrency=1','test/auth-jwks-resolver.cjs','test/auth-session-write-authority.cjs','test/user-profile-write-authority.cjs','test/marketplace.cjs','test/job-search.cjs','test/job-drafts.cjs','test/owned-jobs.cjs','test/offer-list.cjs','test/application-detail.cjs'],
          { cwd: fileURLToPath(new URL('../../../../services/marketplace/', import.meta.url)), env: { ...env, MARKETPLACE_TEST_DATABASE_URL: address.href }, windowsHide: true, stdio: 'inherit' });
        process.exitCode = await new Promise((resolve, reject) => { market.once('error', reject); market.once('exit', code => resolve(code ?? 1)); });
      }
    }
  }
} catch (error) {
  let detail = String(error.message ?? 'unspecified error').replace(/postgres(?:ql)?:\/\/\S+/gi, '[connection omitted]');
  for (const secret of [bootstrapPassword, ...Object.values(passwords)]) detail = detail.replaceAll(secret, '[redacted]');
  console.error(`Disposable JNP verification failed at ${stage} (${error.code ?? 'error'}): ${detail.replace(/[\r\n]/g,' ').slice(0,240)}`); process.exitCode = 1;
} finally {
  for (const pool of setupPools) await pool.end();
  if (started) await cluster.stop();
  // No automatic deletion. The external fence and app cluster survive together
  // for explicit reconciliation/review, in distinct restore directories.
  console.log(`Stopped owned disposable resources; retained evidence: ${directory}`);
}
