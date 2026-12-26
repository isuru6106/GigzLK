// Owns a disposable cluster; no external DB URLs, fixed ports, credentials or
// existing volumes. Build Auth/User before running this integration suite.
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const execute = promisify(execFile);
const exec = (file, args, options = {}) => execute(file, args, {
  timeout: 120000, maxBuffer: 2000000, windowsHide: true, ...options,
});
const root = fileURLToPath(new URL('../../../', import.meta.url));
const container = 'gigzlk-profile-facts-' + randomUUID(), password = randomBytes(24).toString('hex');
let started = false, phase = 'cluster startup';
try {
  await exec('docker', ['run', '--rm', '-d', '--name', container, '-e', 'POSTGRES_PASSWORD=' + password,
    '-e', 'POSTGRES_DB=gigzlk_bff_local', '-p', '127.0.0.1::5432', 'postgres:17-bookworm']);
  started = true;
  for (let i = 0; i < 60; i++) {
    try { await exec('docker', ['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']); break; }
    catch { if (i === 59) throw Error(); await new Promise(resolve => setTimeout(resolve, 500)); }
  }
  for (const database of ['gigzlk_auth_ci', 'gigzlk_user_test', 'gigzlk_user_runtime_test']) {
    await exec('docker', ['exec', container, 'createdb', '-U', 'postgres', database]);
    // The existing BFF audit rejects CONNECT inherited through PUBLIC to any
    // foreign DB. Additional test databases must not weaken that isolation.
    await exec('docker', ['exec', container, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1',
      '-c', 'REVOKE ALL ON DATABASE ' + database + ' FROM PUBLIC']);
  }
  const { stdout } = await exec('docker', ['port', container, '5432/tcp']);
  const port = stdout.trim().split(':').pop();
  const database = name => 'postgresql://postgres:' + password + '@127.0.0.1:' + port + '/' + name;
  const env = { ...process.env, NODE_ENV: 'development', DATABASE_URL: database('gigzlk_auth_ci'),
    USER_TEST_DATABASE_URL: database('gigzlk_user_test'), USER_RUNTIME_TEST_DATABASE_URL: database('gigzlk_user_runtime_test'),
    BFF_LOCAL_HOST_TEST_DATABASE_URL: database('gigzlk_bff_local'), BFF_LOCAL_HOST_ISOLATED_RUN: randomBytes(8).toString('hex'),
    PROFILE_FACTS_NATIVE_INTEGRATION: 'true' };
  phase = 'Auth migrations';
  await exec(process.execPath, [fileURLToPath(new URL('../../../services/auth/node_modules/prisma/build/index.js', import.meta.url)), 'migrate', 'deploy'],
    { cwd: root + 'services/auth', env });
  const run = (args, cwd) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, env, stdio: 'inherit', windowsHide: true, timeout: 240000 });
    child.once('error', reject); child.once('exit', code => code === 0 ? resolve() : reject(Error()));
  });
  phase = 'User unit/HTTP/PostgreSQL/runtime isolation';
  await run(['--test', 'test/profiles.cjs', 'test/service-authority.cjs', 'test/core-runtime.cjs', 'test/profile-facts-host.cjs', 'test/runtime.cjs'], root + 'services/user');
  phase = 'joint native Auth/User/restricted BFF';
  await run(['--conditions=react-server', '--test', 'server/auth/local-host.integration.ts'], root + 'apps/marketplace');
} catch {
  console.error('Native profile-facts verification failed at ' + phase);
  process.exitCode = 1;
} finally {
  if (started) await exec('docker', ['rm', '-f', container]);
}
