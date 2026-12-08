// Owns its disposable cluster. Never consumes an external DATABASE_URL, changes
// host roles/users, or migrates a developer/production database.
import EmbeddedPostgres from 'embedded-postgres';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join, relative, isAbsolute } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);
const app = fileURLToPath(new URL('../', import.meta.url));
const auth = resolve(app, '../../services/auth');
const dir = await mkdtemp(join(tmpdir(), 'gigzlk-bff-joint-'));
const nonce = randomBytes(8).toString('hex');
const password = randomBytes(24).toString('hex');
const reservation = createServer();
await new Promise(done => reservation.listen(0, '127.0.0.1', done));
const port = reservation.address().port;
await new Promise(done => reservation.close(done));
const cluster = new EmbeddedPostgres({ databaseDir: join(dir, 'pg'), port, user: 'bff_test_owner', password,
  persistent: true, createPostgresUser: false, autoRehydrateSymlinks: true,
  postgresFlags: ['-h', '127.0.0.1', '-c', 'max_connections=30'], onLog() {}, onError() {} });
let started = false, phase = 'initialization';
try {
  await cluster.initialise(); await cluster.start(); started = true;
  const bffName = 'bff_joint_' + nonce, authName = 'auth_joint_' + nonce;
  await cluster.createDatabase(bffName); await cluster.createDatabase(authName);
  const url = name => `postgresql://bff_test_owner:${password}@127.0.0.1:${port}/${name}`;
  const bff = cluster.getPgClient(bffName, '127.0.0.1'); await bff.connect();
  try { await bff.query(await readFile(join(app, 'server/auth/admission-custody.sql'), 'utf8')); }
  finally { await bff.end(); }
  const env = { ...process.env, DATABASE_URL: url(authName), BFF_CUSTODY_TEST_URL: url(bffName),
    AUTH_JOINT_TEST_URL: url(authName), BFF_ISOLATED_TEST_RUN: nonce, BFF_TEST_TLS_DIR: dir };
  delete env.AUTH_RECOVERY_REGISTRATIONS_FILE;
  phase = 'Auth build';
  await exec(process.execPath, ['node_modules/prisma/build/index.js', 'generate'], { cwd: auth, env, timeout: 180000 });
  await exec(process.execPath, ['node_modules/@nestjs/cli/bin/nest.js', 'build'], { cwd: auth, env, timeout: 180000 });
  phase = 'isolated Auth migration';
  await exec(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { cwd: auth, env, timeout: 180000 });
  phase = 'ephemeral test certificates';
  const openssl = process.platform === 'win32' ? 'C:/Program Files/Git/usr/bin/openssl.exe' : 'openssl';
  const cert = (args) => exec(openssl, args, { cwd: dir, timeout: 30000 });
  await cert(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.crt', '-days', '1', '-subj', '/CN=GigZLK disposable test CA']);
  await cert(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'server.key', '-out', 'server.csr', '-subj', '/CN=localhost']);
  await writeFile(join(dir, 'extensions.cnf'), 'subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\n');
  await cert(['x509', '-req', '-in', 'server.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'server.crt', '-days', '1', '-extfile', 'extensions.cnf']);
  await cert(['verify', '-CAfile', 'ca.crt', 'server.crt']);
  env.NODE_EXTRA_CA_CERTS = join(dir, 'ca.crt');
  if (process.argv.includes('--local-socket')) env.BFF_TEST_TLS_SOCKET = process.platform === 'win32'
    ? `\\\\.\\pipe\\gigzlk-bff-test-${nonce}` : join(dir, 'auth.sock');
  // Loopback test traffic must not pass through an inherited corporate proxy.
  env.NODE_USE_ENV_PROXY = '0'; env.NO_PROXY = '127.0.0.1,localhost';
  phase = 'joint tests';
  const child = spawn(process.execPath, ['--conditions=react-server', '--test', '--test-timeout=60000', '--test-concurrency=1', 'server/auth/integration/durable-joint.test.ts'], { cwd: app, env, stdio: 'inherit', windowsHide: true, timeout: 180000 });
  process.exitCode = await new Promise((done, reject) => { child.once('error', reject); child.once('exit', code => done(code ?? 1)); });
} catch (error) {
  // Do not print connection strings, credentials, key contents or raw HTTP.
  console.error(`Isolated BFF test setup failed at ${phase} (${error.code ?? 'error'}).`);
  process.exitCode = 1;
} finally {
  if (started) await cluster.stop();
  // Only the fresh directory created above, after verifying its resolved scope.
  const rel = relative(resolve(tmpdir()), resolve(dir));
  if (rel && !rel.startsWith('..') && !isAbsolute(rel) && dir.includes('gigzlk-bff-joint-')) await rm(dir, { recursive: true, force: true });
}
