const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { createServer } = require('node:net');
const { once } = require('node:events');
const { test } = require('node:test');
const { Pool } = require('pg');
const { runtimeConfig, databaseConfig } = require('../dist/runtime-config');
const { applyMigrations, checkSchema, migrationPlan } = require('../dist/migrations');
const { createMarketplaceApp } = require('../dist/runtime');

test('Marketplace runtime, migrations and safe startup', async t => {
  const url = new URL(process.env.MARKETPLACE_RUNTIME_TEST_DATABASE_URL);
  assert.equal(url.pathname, '/gigzlk_marketplace_runtime_test');
  const admin = new Pool({ connectionString: url.toString() });
  const schema = 'runtime_' + randomUUID().replaceAll('-', '');
  // Identifiers are generated here, never read from requests or configuration.
  await admin.query('CREATE SCHEMA ' + schema);
  url.searchParams.set('options', '-c search_path=' + schema);
  const env = { MARKETPLACE_DATABASE_URL: url.toString(), PORT: '3012' };
  const config = runtimeConfig(env);
  const scoped = new Pool(databaseConfig(env));
  let app;
  let child;
  try {
    await t.test('rejects missing/malformed configuration without disclosing credentials', () => {
      for (const bad of [{}, { MARKETPLACE_DATABASE_URL: url.toString() }, { MARKETPLACE_DATABASE_URL: 'mysql://private:secret@host/db' },
        { ...env, PORT: '0' }, { ...env, PORT: '65536' }, { ...env, PORT: '3000bad' },
        { ...env, HOST: 'unexpected' }]) {
        assert.throws(() => runtimeConfig(bad), error => !/private|secret/.test(error.message));
      }
    });
    app = await createMarketplaceApp(config);
    await app.listen(0, '127.0.0.1');
    const base = await app.getUrl();
    const get = async path => {
      const response = await fetch(base + path, { signal: AbortSignal.timeout(8000) });
      return { status: response.status, body: await response.json(), cache: response.headers.get('cache-control') };
    };
    await t.test('starts before migration, reports live and not ready without creating tables', async () => {
      assert.deepEqual(await get('/health/live'), { status: 200, body: { status: 'UP', service: 'marketplace' }, cache: 'no-store' });
      const result = await get('/health/ready');
      assert.equal(result.status, 503);
      assert.deepEqual(result.body, { status: 'DOWN', service: 'marketplace' });
      assert.equal(result.cache, 'no-store');
      assert.equal((await scoped.query("SELECT to_regclass('marketplace_job') AS name")).rows[0].name, null);
    });
    await t.test('serializes concurrent migrations and permits identical reruns', async () => {
      await Promise.all([applyMigrations(config.database), applyMigrations(config.database)]);
      await applyMigrations(config.database);
      assert.equal((await scoped.query('SELECT count(*)::int AS n FROM marketplace_schema_migration')).rows[0].n, migrationPlan().length);
      await checkSchema(scoped);
      assert.deepEqual(await get('/health/ready'), { status: 200, body: {
        status: 'UP', service: 'marketplace', businessRoutes: 'DISABLED' }, cache: 'no-store' });
    });
    await t.test('blocks all business paths and methods without mounting domain controllers', async () => {
      const id=randomUUID();
      const requests=[
        ['/jobs','GET'],['/jobs','POST'],['/jobs/'+id,'GET'],['/jobs/'+id,'PATCH'],
        ['/jobs/'+id+'/close','POST'],['/jobs/'+id+'/applications','GET'],
        ['/jobs/'+id+'/applications','POST'],['/applications','GET'],
        ['/applications/'+id+'/transition','POST'],['/offers','POST'],
        ['/offers/'+id,'GET'],['/offers/'+id+'/decision','POST'],
        ['/job-drafts','GET'],['/job-drafts','POST'],['/job-drafts/'+id+'/publish','POST']
      ];
      for(const [path,method] of requests){
        const response=await fetch(base+'/internal/v1/marketplace'+path,{
          method,headers:{Authorization:'Bearer TEST_CANNOT_GRANT_ACCESS'}
        });
        assert.equal(response.status,503);
        assert.equal((await response.json()).code,'AUTH_UNAVAILABLE');
        assert.equal(response.headers.get('cache-control'),'no-store');
      }
      for(const table of ['marketplace_job','marketplace_application','marketplace_offer','marketplace_contract_handoff','marketplace_job_draft']){
        assert.equal((await scoped.query('SELECT count(*)::int AS n FROM '+table)).rows[0].n,0);
      }
    });
    await t.test('rejects changed history; readiness recovers only when history matches', async () => {
      const row = (await scoped.query('SELECT name, checksum FROM marketplace_schema_migration ORDER BY name LIMIT 1')).rows[0];
      await scoped.query('UPDATE marketplace_schema_migration SET checksum = $1 WHERE name = $2', ['0'.repeat(64), row.name]);
      await assert.rejects(() => applyMigrations(config.database));
      assert.equal((await get('/health/ready')).status, 503);
      await scoped.query('UPDATE marketplace_schema_migration SET checksum = $1 WHERE name = $2', [row.checksum, row.name]);
      assert.equal((await get('/health/ready')).status, 200);
    });
    await t.test('refuses legacy tables and rolls back earlier migrations when migration 004 fails', async () => {
      const legacy = 'legacy_' + randomUUID().replaceAll('-', '');
      await admin.query('CREATE SCHEMA ' + legacy);
      const legacyUrl = new URL(url);
      legacyUrl.searchParams.set('options', '-c search_path=' + legacy);
      const legacyConfig = databaseConfig({ MARKETPLACE_DATABASE_URL: legacyUrl.toString() });
      const legacyPool = new Pool(legacyConfig);
      try {
        await legacyPool.query('CREATE TABLE marketplace_contract_handoff (sentinel text)');
        await legacyPool.query("INSERT INTO marketplace_contract_handoff VALUES ('preserve')");
        await assert.rejects(() => applyMigrations(legacyConfig));
        assert.deepEqual((await legacyPool.query('SELECT sentinel FROM marketplace_contract_handoff')).rows, [{ sentinel: 'preserve' }]);
        assert.equal((await legacyPool.query("SELECT to_regclass('marketplace_schema_migration') AS name")).rows[0].name, null);
        assert.equal((await legacyPool.query("SELECT to_regclass('marketplace_job') AS name")).rows[0].name, null);
      } finally { await legacyPool.end(); }
    });
    await t.test('reports unavailable persistence without affecting liveness or exposing connection details', async () => {
      const unavailable = new URL(url);
      unavailable.port = '1';
      const isolated = await createMarketplaceApp(runtimeConfig({ MARKETPLACE_DATABASE_URL: unavailable.toString(), PORT: '3012' }));
      try {
        await isolated.listen(0, '127.0.0.1');
        const response = await fetch((await isolated.getUrl()) + '/health/ready', { signal: AbortSignal.timeout(8000) });
        assert.equal(response.status, 503);
        assert.deepEqual(await response.json(), { status: 'DOWN', service: 'marketplace' });
        assert.equal((await fetch((await isolated.getUrl()) + '/health/live')).status, 200);
      } finally { await isolated.close(); }
    });
    await t.test('runs the real entry point and shuts down on SIGTERM', async () => {
      const reservation = createServer();
      reservation.listen(0, '127.0.0.1');
      await once(reservation, 'listening');
      const port = reservation.address().port;
      await new Promise(resolve => reservation.close(resolve));
      child = spawn(process.execPath, ['dist/main.js'], {
        cwd: require('node:path').join(__dirname, '..'),
        env: { ...process.env, ...env, PORT: String(port), HOST: '127.0.0.1' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      child.stderr.on('data', () => {});
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Marketplace startup timed out')), 10000);
        child.once('error', error => { clearTimeout(timer); reject(error); });
        child.once('exit', () => { clearTimeout(timer); reject(new Error('Marketplace exited before startup')); });
        child.stdout.on('data', data => {
          output += data.toString();
          if (output.includes('Marketplace runtime started')) { clearTimeout(timer); resolve(); }
        });
      });
      assert.equal((await fetch('http://127.0.0.1:' + port + '/health/ready')).status, 200);
      const exited = once(child, 'exit');
      child.kill('SIGTERM');
      const timeout = setTimeout(() => child?.kill('SIGKILL'), 5000);
      try {
        const [code, signal] = await exited;
        // Windows terminates the child directly; Unix uses Nest shutdown hooks.
        if (process.platform !== 'win32') assert.ok(code === 0 || signal === 'SIGTERM');
      } finally { clearTimeout(timeout); child = undefined; }
    });
  } finally {
    if (child && child.exitCode === null) child.kill('SIGKILL');
    if (app) await app.close();
    await scoped.end();
    await admin.end();
    // Schemas are kept in this disposable database for inspection; no shared
    // tables or pre-existing fixtures are removed.
  }
});
