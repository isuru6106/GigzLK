// Disposable cluster-level fixture test. Never use deployment credentials here.
require('../../services/contract/node_modules/reflect-metadata');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { Pool, Client } = require('../../services/contract/node_modules/pg');
const { join } = require('node:path');

const run = randomBytes(8).toString('hex');
const prefix = 'm2iso_' + run + '_';
const services = [
  { name: 'user', tables: ['user_profile', 'user_service_assertion_replay'], app: 'createUserApp' },
  { name: 'marketplace', tables: ['marketplace_job', 'marketplace_application', 'marketplace_offer', 'marketplace_contract_handoff', 'marketplace_job_draft', 'marketplace_event_control', 'marketplace_event_outbox', 'marketplace_job_metadata_control'], app: 'createMarketplaceApp' },
  { name: 'contract', tables: ['accepted_contract', 'contract_service_assertion_replay', 'contract_http_control', 'contract_handoff_request', 'contract_event_control', 'contract_event_outbox'], app: 'createContractApp' },
].map(service => ({ ...service, database: prefix + service.name,
  migrator: prefix + service.name + '_m', runtime: prefix + service.name + '_r',
  migrationPassword: randomBytes(24).toString('base64url'), runtimePassword: randomBytes(24).toString('base64url') }));
const createdRoles = new Set();
const createdDatabases = new Set();
let admin;
let adminUrl;
let stage = 'initialization';

function identifier(value) {
  assert.ok(value.startsWith(prefix) && /^[a-z0-9_]+$/.test(value) && value.length < 64);
  return '"' + value + '"';
}

function connection(service, runtime = false, database = service.database) {
  const url = new URL(adminUrl);
  url.pathname = '/' + database;
  url.username = runtime ? service.runtime : service.migrator;
  url.password = runtime ? service.runtimePassword : service.migrationPassword;
  return { connectionString: url.toString(), connectionTimeoutMillis: 2000,
    query_timeout: 5000, statement_timeout: 4000, max: 2 };
}

async function denied(operation) {
  await assert.rejects(operation, error => error.code === '42501');
}

async function createFixture(service) {
  for (const [role, password] of [[service.migrator, service.migrationPassword], [service.runtime, service.runtimePassword]]) {
    identifier(role);
    // PostgreSQL formats identifiers and passwords; no shell interpolation or logs.
    const statement = await admin.query(`SELECT format(
      'CREATE ROLE %I LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT', $1::text, $2::text) AS sql`, [role, password]);
    await admin.query(statement.rows[0].sql);
    createdRoles.add(role);
  }
  await admin.query('CREATE DATABASE ' + identifier(service.database) + ' OWNER ' + identifier(service.migrator));
  createdDatabases.add(service.database);
  await admin.query('REVOKE ALL ON DATABASE ' + identifier(service.database) + ' FROM PUBLIC');
  await admin.query('GRANT CONNECT ON DATABASE ' + identifier(service.database) + ' TO ' + identifier(service.runtime));
}

async function verify(service) {
  const root = join(__dirname, '../../services', service.name, 'dist');
  const { applyMigrations } = require(join(root, 'migrations'));
  const { runtimeConfig } = require(join(root, 'runtime-config'));
  const createApp = require(join(root, 'runtime'))[service.app];
  const migrator = new Pool(connection(service));
  const runtime = new Pool(connection(service, true));
  let app;
  const ledger = service.name + '_schema_migration';
  const tables = [...service.tables, ledger];
  try {
    stage = service.name + ' migration ownership';
    await migrator.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
    await migrator.query('GRANT USAGE ON SCHEMA public TO ' + identifier(service.runtime));
    await applyMigrations(connection(service));
    await migrator.query('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC');
    // Explicit grants on current tables only. Future tables gain no runtime access.
    for (const table of tables) {
      assert.ok(/^[a-z_]+$/.test(table));
      await migrator.query('GRANT SELECT ON ' + table + ' TO ' + identifier(service.runtime));
    }
    await migrator.query('CREATE TABLE isolation_probe (value integer)');
    await migrator.query('INSERT INTO isolation_probe VALUES (1)');
    const owners = await migrator.query(`SELECT tablename, tableowner FROM pg_tables
      WHERE schemaname = 'public' AND tablename = ANY($1::text[])`, [tables]);
    assert.equal(owners.rows.length, tables.length);
    assert.ok(owners.rows.every(row => row.tableowner === service.migrator));

    stage = service.name + ' runtime identity and role attributes';
    const identity = (await runtime.query('SELECT current_user AS actor, session_user AS login, current_database() AS database')).rows[0];
    assert.deepEqual(identity, { actor: service.runtime, login: service.runtime, database: service.database });
    const attributes = (await runtime.query(`SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, rolinherit
      FROM pg_roles WHERE rolname = current_user`)).rows[0];
    assert.ok(Object.values(attributes).every(value => value === false));
    assert.equal((await runtime.query("SELECT pg_has_role(current_user, $1, 'MEMBER') AS member", [service.migrator])).rows[0].member, false);
    const privileges = (await runtime.query(`SELECT
      has_database_privilege(current_user, current_database(), 'CREATE') AS create_db,
      has_database_privilege(current_user, current_database(), 'TEMP') AS temp,
      has_schema_privilege(current_user, 'public', 'CREATE') AS create_schema`)).rows[0];
    assert.ok(Object.values(privileges).every(value => value === false));

    stage = service.name + ' restricted runtime readiness';
    const name = service.name.toUpperCase() + '_DATABASE_URL';
    app = await createApp(runtimeConfig({ [name]: connection(service, true).connectionString, PORT: '3012' }));
    await app.listen(0, '127.0.0.1');
    const base = await app.getUrl();
    const health = async path => {
      const response = await fetch(base + path, { signal: AbortSignal.timeout(8000) });
      assert.equal(response.headers.get('cache-control'), 'no-store');
      return { status: response.status, body: await response.json() };
    };
    assert.deepEqual(await health('/health/ready'), { status: 200,
      body: { status: 'UP', service: service.name, businessRoutes: 'DISABLED' } });
    await migrator.query('REVOKE SELECT ON ' + ledger + ' FROM ' + identifier(service.runtime));
    assert.deepEqual(await health('/health/ready'), { status: 503, body: { status: 'DOWN', service: service.name } });
    assert.equal((await health('/health/live')).status, 200);
    await migrator.query('GRANT SELECT ON ' + ledger + ' TO ' + identifier(service.runtime));
    assert.equal((await health('/health/ready')).status, 200);

    if (service.name === 'marketplace') {
      stage = 'marketplace metadata control SELECT-only and readiness revocation';
      const permissions = (await runtime.query(`SELECT
        has_table_privilege(current_user,'marketplace_job_metadata_control','SELECT') AS readable,
        has_any_column_privilege(current_user,'marketplace_job_metadata_control','INSERT') AS insertable,
        has_any_column_privilege(current_user,'marketplace_job_metadata_control','UPDATE') AS updatable,
        has_any_column_privilege(current_user,'marketplace_job_metadata_control','REFERENCES') AS referenceable`)).rows[0];
      assert.deepEqual(permissions, { readable: true, insertable: false, updatable: false, referenceable: false });
      await denied(() => runtime.query('UPDATE marketplace_job_metadata_control SET category_ready=category_ready WHERE false'));
      await migrator.query('REVOKE SELECT ON marketplace_job_metadata_control FROM ' + identifier(service.runtime));
      assert.equal((await health('/health/ready')).status, 503);
      assert.equal((await health('/health/live')).status, 200);
      await migrator.query('GRANT SELECT ON marketplace_job_metadata_control TO ' + identifier(service.runtime));
      assert.equal((await health('/health/ready')).status, 200);
    }

    stage = service.name + ' denied schema and data changes';
    await denied(() => runtime.query('CREATE TABLE public.denied_probe (id integer)'));
    await denied(() => runtime.query('CREATE TEMP TABLE denied_temp (id integer)'));
    await denied(() => runtime.query('CREATE SCHEMA denied_schema'));
    await denied(() => runtime.query('SET ROLE ' + identifier(service.migrator)));
    await denied(() => runtime.query('SELECT * FROM isolation_probe'));
    for (const table of tables) {
      // WHERE false avoids changing data even if a regression grants DML.
      await runtime.query('SELECT * FROM ' + table + ' LIMIT 0');
      const acl = (await runtime.query(`SELECT
        has_table_privilege(current_user, $1, 'INSERT') AS i,
        has_table_privilege(current_user, $1, 'UPDATE') AS u,
        has_table_privilege(current_user, $1, 'DELETE') AS d,
        has_table_privilege(current_user, $1, 'TRUNCATE') AS t,
        has_table_privilege(current_user, $1, 'REFERENCES') AS r,
        has_table_privilege(current_user, $1, 'TRIGGER') AS g`, [table])).rows[0];
      assert.ok(Object.values(acl).every(value => value === false));
      await denied(() => runtime.query('INSERT INTO ' + table + ' SELECT * FROM ' + table + ' WHERE false'));
      const column = (await migrator.query(`SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position LIMIT 1`, [table])).rows[0].column_name;
      assert.ok(/^[a-z_]+$/.test(column));
      await denied(() => runtime.query('UPDATE ' + table + ' SET ' + column + ' = ' + column + ' WHERE false'));
      await denied(() => runtime.query('DELETE FROM ' + table + ' WHERE false'));
      await denied(() => runtime.query('TRUNCATE ' + table + ' CASCADE'));
      await denied(() => runtime.query('ALTER TABLE ' + table + ' ADD COLUMN forbidden integer'));
      await denied(() => runtime.query('DROP TABLE ' + table + ' CASCADE'));
    }

    stage = service.name + ' cross-service connection denial';
    for (const other of services.filter(other => other !== service)) {
      assert.equal((await runtime.query("SELECT has_database_privilege(current_user, $1, 'CONNECT') AS allowed", [other.database])).rows[0].allowed, false);
      const foreign = new Client(connection(service, true, other.database));
      try { await denied(() => foreign.connect()); }
      finally { await foreign.end(); }
    }
    console.log('PASS: ' + service.name + ' actual runtime login, readiness/revocation, read allowlist, denied DDL/DML/history edits and cross-service connections.');
  } finally {
    if (app) await app.close();
    await Promise.all([runtime.end(), migrator.end()]);
  }
}

async function cleanup() {
  let failed = false;
  for (const service of services.slice().reverse()) {
    if (createdDatabases.has(service.database)) {
      try {
        const owner = (await admin.query(`SELECT pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname = $1`, [service.database])).rows[0];
        assert.equal(owner?.owner, service.migrator, 'Refuse cleanup if fixture ownership changed');
        // No FORCE or broad database/role enumeration. Live connections cause failure.
        await admin.query('DROP DATABASE ' + identifier(service.database));
        createdDatabases.delete(service.database);
      } catch { failed = true; }
    }
    if (!createdDatabases.has(service.database)) {
      for (const role of [service.runtime, service.migrator]) {
        if (createdRoles.has(role)) {
          try { await admin.query('DROP ROLE ' + identifier(role)); createdRoles.delete(role); }
          catch { failed = true; }
        }
      }
    }
  }
  assert.equal(failed, false, 'Disposable fixture cleanup failed; inspect this test run');
}

async function main() {
  try {
    adminUrl = new URL(process.env.MEMBER2_ISOLATION_ADMIN_DATABASE_URL);
    assert.equal(adminUrl.pathname, '/gigzlk_member2_isolation_test');
    assert.ok(['postgres:', 'postgresql:'].includes(adminUrl.protocol));
    // Inherited search_path/options must not point fixtures at an existing schema.
    assert.equal(adminUrl.search, '');
    admin = new Pool({ connectionString: adminUrl.toString(), connectionTimeoutMillis: 2000, query_timeout: 10000 });
    const identity = (await admin.query('SELECT current_database() AS database')).rows[0];
    assert.equal(identity.database, 'gigzlk_member2_isolation_test');
    stage = 'disposable fixture creation';
    for (const service of services) await createFixture(service);
    for (const service of services) await verify(service);
  } finally {
    if (admin) {
      try { await cleanup(); }
      finally { await admin.end(); }
    }
  }
  console.log('PASS: this run\'s three databases and six roles removed; existing service roles untouched.');
}

main().catch(() => {
  console.error('FAIL: Member 2 isolation check or fixture cleanup failed during ' + stage + '; details withheld.');
  process.exitCode = 1;
});
