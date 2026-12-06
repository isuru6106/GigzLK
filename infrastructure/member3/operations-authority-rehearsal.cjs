// Isolated test orchestration. Does not read the shared Docker .env or register live keys.
const { spawn, fork } = require('node:child_process');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { resolve, join, dirname, basename } = require('node:path');
const { randomBytes } = require('node:crypto');
const { createRequire } = require('node:module');
const { setTimeout: delay } = require('node:timers/promises');

const repo = resolve(__dirname, '../..');
const authRoot = join(repo, 'services/auth');
const contractRoot = join(repo, 'services/contract');
const operationsRoot = join(repo, 'services/operations');
const password = randomBytes(24).toString('hex');
const container = 'operations-authority-' + randomBytes(8).toString('hex');
const reuseDependencies = process.argv.includes('--reuse-dependencies');
let directory, created = false, host;

function run(command, args, cwd = repo, env = process.env, quiet = false) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', data => { if (output.length < 2_000_000) output += data.toString(); });
    // Dependency tooling may echo connection details on failure; do not forward raw output.
    child.stderr.on('data', () => {});
    const timer = setTimeout(() => { child.kill(); reject(new Error('Rehearsal command timed out')); }, 600_000);
    child.on('error', () => { clearTimeout(timer); reject(new Error('Rehearsal command could not start')); });
    child.on('close', code => {
      clearTimeout(timer);
      if (!quiet) for (const line of output.split(/\r?\n/)) {
        if (/^(?:\[INFO\] (?:Tests run:|BUILD SUCCESS)|AUTHORITY REHEARSAL PASS:)/.test(line)) console.log(line);
      }
      if (code !== 0) reject(new Error('Rehearsal command failed; inspect the named stage and local test reports'));
      else resolveRun(output.trim());
    });
  });
}
function npm(args, cwd, env) {
  return process.platform === 'win32'
    ? run('cmd.exe', ['/d', '/c', 'npm.cmd', ...args], cwd, env)
    : run('npm', args, cwd, env);
}
async function stopHost() {
  if (!host) return;
  if (host.exitCode !== null) {
    if (host.exitCode !== 0) throw new Error('Fixture host exited unsuccessfully');
    return;
  }
  const exited = new Promise(resolveExit => host.once('exit', resolveExit));
  if (host.connected) host.send({ command: 'stop' });
  await Promise.race([exited, delay(10_000)]);
  if (host.exitCode === null) {
    host.kill(); await Promise.race([exited, delay(2000)]);
    throw new Error('Fixture shutdown timed out');
  }
  if (host.exitCode !== 0) throw new Error('Fixture shutdown failed');
}

async function main() {
  let stage = 'temporary PostgreSQL startup';
  try {
    directory = await mkdtemp(join(tmpdir(), 'gigzlk-authority-rehearsal-'));
    console.log('Starting isolated Auth/Contract PostgreSQL; no shared database or credentials used.');
    await run('docker', ['run', '-d', '--name', container, '-p', '127.0.0.1::5432',
      '-e', 'POSTGRES_USER=ci', '-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_DB=gigzlk_operations_auth_rehearsal',
      'postgres:17-bookworm'], repo, { ...process.env, POSTGRES_PASSWORD: password }, true);
    created = true;
    let ready = false;
    for (let attempt = 0; attempt < 40; attempt++) {
      try {
        await run('docker', ['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'ci', '-d', 'gigzlk_operations_auth_rehearsal'], repo, process.env, true);
        ready = true; break;
      } catch { await delay(500); }
    }
    if (!ready) throw new Error('Temporary PostgreSQL not ready');
    const binding = await run('docker', ['port', container, '5432/tcp'], repo, process.env, true);
    if (!/^127\.0\.0\.1:[0-9]+$/.test(binding)) throw new Error('Unexpected temporary PostgreSQL binding');
    const authUrl = 'postgresql://ci:' + password + '@' + binding + '/gigzlk_operations_auth_rehearsal';
    const contractUrl = 'postgresql://ci:' + password + '@' + binding + '/gigzlk_operations_contract_rehearsal';
    const env = { ...process.env, DATABASE_URL: authUrl, REHEARSAL_AUTH_DATABASE_URL: authUrl,
      REHEARSAL_CONTRACT_DATABASE_URL: contractUrl, REHEARSAL_DIRECTORY: directory };
    stage = reuseDependencies ? 'Auth build using installed dependencies' : 'locked Auth install and build'; console.log(stage);
    if (!reuseDependencies) await npm(['ci', '--no-audit', '--no-fund'], authRoot, env);
    await npm(['run', 'build'], authRoot, env);
    stage = 'Auth migrations'; console.log(stage);
    await npm(['exec', '--', 'prisma', 'migrate', 'deploy'], authRoot, env);
    stage = reuseDependencies ? 'Contract build using installed dependencies' : 'locked Contract install and build'; console.log(stage);
    if (!reuseDependencies) await npm(['ci', '--no-audit', '--no-fund'], contractRoot, env);
    await npm(['run', 'build'], contractRoot, env);
    const { Client } = createRequire(join(authRoot, 'package.json'))('pg');
    const admin = new Client({ connectionString: authUrl });
    try { await admin.connect(); await admin.query('CREATE DATABASE gigzlk_operations_contract_rehearsal'); }
    finally { await admin.end(); }

    stage = 'real Auth and Contract HTTP fixture startup'; console.log(stage);
    host = fork(join(__dirname, 'operations-authority-host.cjs'), [], {
      cwd: repo, env, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    await new Promise((resolveReady, reject) => {
      const timer = setTimeout(() => reject(new Error('Fixture startup timed out')), 30_000);
      host.once('error', () => { clearTimeout(timer); reject(new Error('Fixture startup failed')); });
      host.once('exit', () => { clearTimeout(timer); reject(new Error('Fixture host exited')); });
      host.on('message', message => {
        if (message?.status === 'ready') { clearTimeout(timer); resolveReady(); }
        if (message?.status === 'failed') { clearTimeout(timer); reject(new Error('Fixture initialization failed')); }
      });
    });
    stage = 'Java clients against real HTTP, session and replay persistence'; console.log(stage);
    const testEnv = { ...process.env, OPERATIONS_AUTHORITY_REHEARSAL_FILE: join(directory, 'fixture.json') };
    const maven = ['--batch-mode', '--no-transfer-progress', '-Dtest=AuthorityRehearsalIT', 'test'];
    if (process.platform === 'win32') await run('cmd.exe', ['/d', '/c', 'mvnw.cmd', ...maven], operationsRoot, testEnv);
    else await run('bash', ['./mvnw', ...maven], operationsRoot, testEnv);
  } catch {
    console.error('Operations authority rehearsal failed during: ' + stage);
    process.exitCode = 1;
  } finally {
    await stopHost().catch(() => { console.error('Fixture host cleanup failed'); process.exitCode = 1; });
    if (created) await run('docker', ['rm', '-fv', container], repo, process.env, true).catch(() => {
      console.error('Temporary rehearsal container cleanup failed'); process.exitCode = 1;
    });
    if (directory) {
      // Only remove the directory generated by this run, inside the OS temporary root.
      if (dirname(directory) !== resolve(tmpdir()) || !basename(directory).startsWith('gigzlk-authority-rehearsal-'))
        throw new Error('Unexpected temporary directory');
      await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }
  if (!process.exitCode) console.log('Operations authority rehearsal passed. Live resource/action policy and business routes remain unchanged.');
}
main().catch(() => { console.error('Rehearsal cleanup failed'); process.exitCode = 1; });
