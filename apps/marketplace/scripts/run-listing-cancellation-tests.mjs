// Owns new disposable resources only; never uses inherited database URLs.
import EmbeddedPostgres from 'embedded-postgres';
import { Pool } from 'pg';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const app = fileURLToPath(new URL('../', import.meta.url));
const directory = await mkdtemp(join(tmpdir(), 'gigzlk-listing-cancel-'));
const nonce = randomBytes(8).toString('hex');
await writeFile(join(directory, 'experiment.json'), JSON.stringify({ experiment: 'LISTING-CANCEL-REVIEW', nonce }), { flag: 'wx' });
const reserved = createServer(); await new Promise(resolve => reserved.listen(0, '127.0.0.1', resolve));
const port = reserved.address().port; await new Promise(resolve => reserved.close(resolve));
const password = randomBytes(32).toString('hex');
const cluster = new EmbeddedPostgres({ databaseDir: join(directory, 'pg'), port, user: 'listing_fixture_owner', password,
  authMethod: 'scram-sha-256', persistent: true, createPostgresUser: false, autoRehydrateSymlinks: true,
  postgresFlags: ['-h', '127.0.0.1', '-c', 'max_connections=30'], onLog() {}, onError() {} });
const dbNames = { bff: 'listing_bff_' + nonce, marketplace: 'listing_market_' + nonce };
const roles = ['listing_bff_runtime', 'listing_market_runtime', 'listing_observer'];
const passwords = Object.fromEntries(roles.map(role => [role, randomBytes(32).toString('hex')]));
const options = (user, database) => ({ host: '127.0.0.1', port, user, database,
  password: user === 'listing_fixture_owner' ? password : passwords[user], max: 2, connectionTimeoutMillis: 1000, query_timeout: 3000 });
const setup = []; let started = false, stage = 'initialization';
try {
  await cluster.initialise(); await cluster.start(); started = true;
  const admin = new Pool(options('listing_fixture_owner', 'postgres')); setup.push(admin);
  for (const role of roles) await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD '${passwords[role]}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`);
  for (const name of Object.values(dbNames)) {
    await admin.query(`CREATE DATABASE ${name}`); await admin.query(`REVOKE ALL ON DATABASE ${name} FROM PUBLIC`);
    await admin.query(`GRANT CONNECT ON DATABASE ${name} TO listing_observer`);
  }
  await admin.query(`GRANT CONNECT ON DATABASE ${dbNames.bff} TO listing_bff_runtime`);
  await admin.query(`GRANT CONNECT ON DATABASE ${dbNames.marketplace} TO listing_market_runtime`);
  const bff = new Pool(options('listing_fixture_owner', dbNames.bff)), market = new Pool(options('listing_fixture_owner', dbNames.marketplace)); setup.push(bff, market);
  stage = 'fixture migrations';
  await bff.query('REVOKE ALL ON SCHEMA public FROM PUBLIC; GRANT USAGE ON SCHEMA public TO listing_bff_runtime,listing_observer');
  await market.query('REVOKE ALL ON SCHEMA public FROM PUBLIC; GRANT USAGE ON SCHEMA public TO listing_market_runtime,listing_observer');
  await bff.query(await readFile(new URL('../server/jobs/cancellation-intent.sql', import.meta.url), 'utf8'));
  await bff.query(await readFile(new URL('../server/jobs/listing-receipt.sql', import.meta.url), 'utf8'));
  await bff.query('INSERT INTO bff_listing_cancel_control VALUES(1,100)');
  await bff.query(`GRANT SELECT,UPDATE(max_records) ON bff_listing_cancel_control TO listing_bff_runtime;
    GRANT SELECT,INSERT(operation_id,command),UPDATE(complete) ON bff_listing_cancel_intent TO listing_bff_runtime;
    GRANT SELECT,INSERT ON bff_listing_cancel_receipt TO listing_bff_runtime;
    GRANT SELECT ON bff_listing_cancel_intent,bff_listing_cancel_receipt TO listing_observer;`);
  await bff.query(await readFile(new URL('../server/auth/admission-custody.sql', import.meta.url), 'utf8'));
  await bff.query(`INSERT INTO bff_admission_control VALUES(1,'listing-fixture-bff',true,100);
    GRANT SELECT,UPDATE(max_records) ON bff_admission_control TO listing_bff_runtime;
    GRANT SELECT,UPDATE(recovery_pending,disabled_at,deleted_at,custody_ciphertext,lease_fence,lease_until) ON bff_admission_custody TO listing_bff_runtime;`);
  for (const name of ['001_job_publication_application_submission.sql', '002_job_lifecycle.sql', '003_application_management.sql', '004_offers.sql', '005_job_drafts.sql'])
    await market.query(await readFile(new URL('../../../services/marketplace/migrations/' + name, import.meta.url), 'utf8'));
  await market.query('GRANT SELECT,UPDATE(state,revision) ON marketplace_job TO listing_market_runtime; GRANT SELECT ON marketplace_job TO listing_observer');
  const records = [];
  for (let index = 0; index < 24; index++) {
    const record = { jobId: randomUUID(), accountId: randomUUID(), sessionId: randomUUID(), contextId: randomUUID(),
      namespaceId: randomUUID(), epoch: randomUUID(), attemptComponent: randomUUID(), attemptId: randomUUID(), operationId: randomUUID(), recoveryJobId: randomUUID() };
    await market.query('INSERT INTO marketplace_job(id,publisher_id,request_id,title,description,budget_minor,original_title,original_description,original_budget_minor) VALUES($1,$2,$3,$4,$5,100,$4,$5,100)',
      [record.jobId, record.accountId, randomUUID(), 'Disposable listing', 'Synthetic isolated listing']);
    if (index === 2 || index === 12) {
      const binding = { callerIssuer: 'urn:test:listing:bff', serviceAudience: 'urn:test:listing:auth', application: 'MARKETPLACE',
        contextBinding: record.contextId, operationId: record.operationId, bffEpoch: 'listing-fixture-bff', selectionGeneration: 1, operationFence: 1 };
      await bff.query('INSERT INTO bff_admission_custody(caller_issuer,context_binding,binding,job_id) VALUES($1,$2,$3::jsonb,$4)', [binding.callerIssuer, binding.contextBinding, JSON.stringify(binding), record.recoveryJobId]);
      await bff.query('UPDATE bff_admission_custody SET admission=$3::jsonb WHERE caller_issuer=$1 AND context_binding=$2', [binding.callerIssuer, binding.contextBinding, JSON.stringify({ namespaceId: record.namespaceId, epoch: record.epoch, attemptComponent: record.attemptComponent })]);
      if (index === 2) await bff.query(`UPDATE bff_admission_custody SET disabled_at=clock_timestamp(),deleted_at=clock_timestamp(),lease_fence=1,
        lease_until=clock_timestamp()+interval '1 hour' WHERE context_binding=$1`, [record.contextId]);
    }
    records.push(record);
  }
  for (const pool of setup) await pool.end(); setup.length = 0;
  stage = 'listing route integration';
  const config = { nonce, directory, records, bff: options('listing_bff_runtime', dbNames.bff), marketplace: options('listing_market_runtime', dbNames.marketplace),
    observerBff: options('listing_observer', dbNames.bff), observerMarket: options('listing_observer', dbNames.marketplace) };
  const env = { ...process.env, LISTING_DISPOSABLE_CONFIG: JSON.stringify(config), NODE_USE_ENV_PROXY: '0', NO_PROXY: 'localhost,127.0.0.1' };
  for (const key of ['DATABASE_URL', 'MARKETPLACE_DATABASE_URL', 'PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE']) delete env[key];
  const child = spawn(process.execPath, ['--conditions=react-server', '--test', '--test-concurrency=1', '--test-timeout=60000', 'server/jobs/integration/listing-cancellation.test.ts'],
    { cwd: app, env, windowsHide: true, stdio: 'inherit' });
  process.exitCode = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', code => resolve(code ?? 1)); });
} catch (error) { console.error(`Disposable listing verification failed at ${stage} (${error.code ?? 'error'}).`); process.exitCode = 1; }
finally {
  for (const pool of setup) await pool.end();
  if (started) await cluster.stop();
  console.log(`Stopped owned listing resources; retained evidence: ${directory}`);
}
