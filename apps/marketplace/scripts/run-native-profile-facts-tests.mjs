// Owns a disposable cluster; no external DB URLs, fixed ports, credentials or
// existing volumes. Build Auth/User before running this integration suite.
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const execute = promisify(execFile);
const defaultExec = (file, args, options = {}) => execute(file, args, {
  timeout: 120000, maxBuffer: 2000000, windowsHide: true, ...options,
});
const root = fileURLToPath(new URL('../../../', import.meta.url));
const ownershipLabel = 'io.gigzlk.profile-facts-run';

export async function cleanupOwnedContainer(exec, ownership) {
  let inspected;
  try {
    const { stdout } = await exec('docker', ['inspect', '--type', 'container', '--format',
      '{"id":{{json .Id}},"name":{{json .Name}},"labels":{{json .Config.Labels}}}', ownership.name]);
    inspected = JSON.parse(stdout);
  } catch (error) {
    // Missing is benign (including Docker's own --rm). An inspection failure
    // grants no deletion authority and must not hide a potentially live resource.
    const missing = error?.code === 1 && typeof error.stderr === 'string' &&
      ['No such object: ', 'No such container: '].some(prefix => error.stderr.trim().endsWith(prefix + ownership.name));
    return missing ? 'missing' : 'inspect-failed';
  }
  if (!inspected || inspected.name !== '/' + ownership.name ||
      typeof inspected.id !== 'string' || !/^[0-9a-f]{64}$/.test(inspected.id) ||
      !inspected.labels || inspected.labels[ownershipLabel] !== ownership.runId) return 'refused';
  try {
    // Remove the inspected immutable ID, not a name that could be replaced
    // between inspect and rm. Never enumerate or delete by a shared prefix.
    await exec('docker', ['rm', '-f', inspected.id]);
    return 'removed';
  } catch { return 'remove-failed'; }
}

export async function runNativeProfileFactsTests(exec = defaultExec, report = console.error) {
// Identity and ownership exist BEFORE invoking Docker, including timeout paths.
const ownership = Object.freeze({ name: 'gigzlk-profile-facts-' + randomUUID(), runId: randomUUID() });
const container = ownership.name, password = randomBytes(24).toString('hex');
let passed = true, phase = 'cluster startup';
try {
  await exec('docker', ['run', '--rm', '-d', '--name', container, '--label', ownershipLabel + '=' + ownership.runId, '-e', 'POSTGRES_PASSWORD=' + password,
    '-e', 'POSTGRES_DB=gigzlk_bff_local', '-p', '127.0.0.1::5432', 'postgres:17-bookworm']);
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
  report('Native profile-facts verification failed at ' + phase);
  passed = false;
} finally {
  const cleanup = await cleanupOwnedContainer(exec, ownership);
  if (!['removed', 'missing'].includes(cleanup)) {
    report('Native profile-facts cleanup ' + cleanup);
    passed = false;
  }
}
return passed;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = await runNativeProfileFactsTests() ? 0 : 1;
}
