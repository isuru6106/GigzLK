// Uses only generated containers, databases and test credentials; never reads the shared .env.
const { spawn } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const { resolve, join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const assert = require('node:assert/strict');
const repo = resolve(__dirname, '../..');
const tag = 'member3-images-' + randomBytes(8).toString('hex');
const password = randomBytes(24).toString('hex');
const network = tag;
const postgres = tag + '-db';
const names = new Set();
let networkCreated = false;
const services = [
  { name: 'payment', port: 3010, live: '/health/live', ready: '/health/ready', table: '"Payment"' },
  { name: 'notification', port: 3011, live: '/health/live', ready: '/health/live', table: '"VerificationNotification"' },
  { name: 'operations', port: 3020, live: '/actuator/health/liveness', ready: '/actuator/health/readiness', table: 'work_schedule' },
];

function docker(args, env = {}, allowFailure = false, timeout = 600_000) {
  return new Promise((resolveRun, reject) => {
    const child = spawn('docker', args, { cwd: repo, env: { ...process.env, ...env }, windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', data => { if (output.length < 2_000_000) output += data.toString(); });
    child.stderr.on('data', () => {}); // Do not forward tooling output that could echo test credentials.
    const timer = setTimeout(() => { child.kill(); reject(new Error('Docker command timed out')); }, timeout);
    child.on('error', () => { clearTimeout(timer); reject(new Error('Docker unavailable')); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 0 && !allowFailure) reject(new Error('Docker command failed'));
      else resolveRun({ output: output.trim(), code });
    });
  });
}
async function sql(database, text) {
  return (await docker(['exec', postgres, 'psql', '-U', 'ci', '-d', database, '-v', 'ON_ERROR_STOP=1', '-Atc', text])).output;
}
async function waitFor(check, description, limit = 120_000) {
  const deadline = Date.now() + limit;
  while (Date.now() < deadline) {
    try { if (await check()) return; } catch { }
    await delay(500);
  }
  throw new Error(description);
}
async function status(base, path, expected, headers = {}) {
  const result = await fetch(base + path, { headers, signal: AbortSignal.timeout(6000) });
  assert.equal(result.status, expected, path + ' status');
  await result.arrayBuffer();
}
async function verifyNodeRuntime(image) {
  const code = "const a=require('node:assert/strict');const fs=require('node:fs');let cli=false;try{require.resolve('@nestjs/cli');cli=true}catch{}a.equal(cli,false);a.equal(fs.existsSync('/app/.env'),false);a.equal(fs.existsSync('/app/.git'),false);a.equal(fs.existsSync('/app/dist/src/main.js'),true)";
  await docker(['run', '--rm', '--entrypoint', 'node', image, '-e', code]);
}

async function main() {
  let stage = 'network/database creation';
  try {
    await docker(['network', 'create', network]); networkCreated = true;
    names.add(postgres);
    await docker(['run', '-d', '--name', postgres, '--network', network,
      '-e', 'POSTGRES_USER=ci', '-e', 'POSTGRES_PASSWORD', 'postgres:17-bookworm'], { POSTGRES_PASSWORD: password });
    await waitFor(async () => (await docker(['exec', postgres, 'pg_isready', '-h', '127.0.0.1', '-U', 'ci'], {}, true)).code === 0,
      'PostgreSQL did not become ready');
    for (const service of services) {
      stage = service.name + ' image/migration'; console.log('Checking ' + stage);
      const database = 'gigzlk_' + service.name + '_container_test';
      await sql('postgres', 'CREATE DATABASE ' + database);
      const url = 'postgresql://ci:' + password + '@' + postgres + ':5432/' + database;
      if (service.name !== 'operations') {
        await docker(['build', '--target', 'migrate', '-t', 'gigzlk-' + service.name + '-migrate:member3-check',
          join(repo, 'services', service.name)]);
        const migration = tag + '-' + service.name + '-migrate'; names.add(migration);
        await docker(['run', '--rm', '--name', migration, '--network', network, '-e', 'DATABASE_URL',
          'gigzlk-' + service.name + '-migrate:member3-check'], { DATABASE_URL: url });
        // Applying deployed migrations again must be safe and must not delete data.
        await docker(['run', '--rm', '--name', migration, '--network', network, '-e', 'DATABASE_URL',
          'gigzlk-' + service.name + '-migrate:member3-check'], { DATABASE_URL: url });
      }
      stage = service.name + ' startup';
      console.log('Checking ' + stage);
      const image = 'gigzlk-' + service.name + ':member3-check';
      const name = tag + '-' + service.name; names.add(name);
      const args = ['run', '-d', '--name', name, '--network', network, '-p', '127.0.0.1::' + service.port];
      const env = {};
      if (service.name === 'operations') {
        args.push('-e', 'OPERATIONS_DB_URL', '-e', 'OPERATIONS_DB_USERNAME=ci', '-e', 'OPERATIONS_DB_PASSWORD');
        env.OPERATIONS_DB_URL = 'jdbc:postgresql://' + postgres + ':5432/' + database;
        env.OPERATIONS_DB_PASSWORD = password;
      } else { args.push('-e', 'DATABASE_URL'); env.DATABASE_URL = url; }
      args.push(image); await docker(args, env);
      const binding = (await docker(['port', name, service.port + '/tcp'])).output;
      assert.match(binding, /^127\.0\.0\.1:[0-9]+$/);
      let base = 'http://' + binding;
      await waitFor(async () => { await status(base, service.ready, 200); return true; }, service.name + ' readiness failed');
      await status(base, service.live, 200);
      assert.notEqual((await docker(['exec', name, 'id', '-u'])).output, '0');
      assert.equal(await sql(database, "SELECT to_regclass('" + service.table + "') IS NOT NULL"), 't');
      if (service.name === 'operations') {
        await status(base, '/api/v1/operations', 403);
        await status(base, '/api/v1/operations', 403, { Authorization: 'Bearer synthetic-untrusted' });
      } else if (service.name === 'payment') {
        await verifyNodeRuntime(image);
        await status(base, '/api/v1/payments/' + randomUUID(), 503, { Authorization: 'Bearer synthetic-untrusted' });
      } else {
        await verifyNodeRuntime(image);
        await status(base, '/internal/v1/notifications/' + randomUUID(), 404);
        assert.equal((await docker(['exec', name, 'node', '-e', "process.stdout.write(process.env.NOTIFICATION_INTERNAL_API_ENABLED+':'+process.env.NOTIFICATION_WORKER_ENABLED)"])).output, 'false:false');
      }
      stage = service.name + ' restart/healthcheck';
      console.log('Checking ' + stage);
      await docker(['restart', name]);
      // Docker can allocate a different ephemeral host port when restarting.
      const restartedBinding = (await docker(['port', name, service.port + '/tcp'])).output;
      assert.match(restartedBinding, /^127\.0\.0\.1:[0-9]+$/);
      base = 'http://' + restartedBinding;
      await waitFor(async () => { await status(base, service.ready, 200); return true; }, service.name + ' restart failed');
      await waitFor(async () => (await docker(['inspect', '--format', '{{.State.Health.Status}}', name])).output === 'healthy',
        service.name + ' Docker healthcheck failed', 40_000);
      if (service.name !== 'operations') {
        const bad = tag + '-' + service.name + '-invalid'; names.add(bad);
        const result = await docker(['run', '--rm', '--name', bad, '--network', network,
          '-e', 'HOST=invalid', '-e', 'DATABASE_URL', image], { DATABASE_URL: url }, true, 30_000);
        assert.notEqual(result.code, 0, 'Invalid HOST must not start');
      }
      console.log('PASS: ' + service.name + ' migrations, non-root startup, access boundary, restart and Docker healthcheck');
      service.runtime = { name, base };
    }
    for (const service of services) {
      await status(service.runtime.base, service.ready, 200);
      assert.equal((await docker(['inspect', '--format', '{{.State.Health.Status}}', service.runtime.name])).output, 'healthy');
    }
    console.log('All three packaged services are healthy concurrently in the isolated test network.');
  } catch (failure) {
    console.error('Container verification failed during: ' + stage);
    console.error(String(failure.message).replaceAll(password, '[redacted]'));
    process.exitCode = 1;
  } finally {
    for (const name of [...names].reverse()) await docker(['rm', '-fv', name], {}, true).catch(() => { process.exitCode = 1; });
    if (networkCreated) {
      const result = await docker(['network', 'rm', network], {}, true);
      if (result.code !== 0) { console.error('Temporary network cleanup failed'); process.exitCode = 1; }
    }
  }
}
main().catch(() => { console.error('Container verification cleanup failed'); process.exitCode = 1; });
