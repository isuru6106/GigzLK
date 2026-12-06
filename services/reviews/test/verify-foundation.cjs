// Owns disposable resources only. No shared .env, databases or volumes are used.
const { spawnSync, spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { resolve, join } = require('node:path');
const { writeFileSync } = require('node:fs');
const { createServer } = require('node:net');
const { setTimeout: delay } = require('node:timers/promises');
const assert = require('node:assert/strict');

async function main() {
  const cwd = resolve(__dirname, '..');
  const name = 'reviews-foundation-' + randomBytes(6).toString('hex');
  const password = randomBytes(24).toString('hex');
  const env = { ...process.env, POSTGRES_PASSWORD: password };
  let created = false, paused = false, app;
  function docker(...args) {
    const result = spawnSync('docker', args, { env, encoding: 'utf8', timeout: 60000, windowsHide: true });
    if (result.status !== 0) throw new Error('Disposable Docker operation failed');
    return result.stdout.trim();
  }
  async function response(port, path) {
    const result = await fetch('http://127.0.0.1:' + port + path, { signal: AbortSignal.timeout(12000), redirect: 'manual' });
    return { status: result.status, body: await result.text() };
  }
  try {
    docker('run', '-d', '--name', name, '-e', 'POSTGRES_USER=reviews_test', '-e', 'POSTGRES_PASSWORD',
      '-e', 'POSTGRES_DB=gigzlk_reviews_test', '-p', '127.0.0.1::5432', 'postgres:17-bookworm');
    created = true;
    let ready = false;
    for (let i = 0; i < 90; i++) {
      try { if (docker('exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'reviews_test').includes('accepting')) { ready = true; break; } } catch {}
      await delay(1000);
    }
    assert.ok(ready, 'Disposable PostgreSQL must be ready');
    const databasePort = docker('port', name, '5432/tcp').split(':').pop();
    Object.assign(env, {
      REVIEWS_DB_URL: 'jdbc:postgresql://127.0.0.1:' + databasePort + '/gigzlk_reviews_test?connectTimeout=3&socketTimeout=3',
      REVIEWS_DB_USERNAME: 'reviews_test', REVIEWS_DB_PASSWORD: password,
      REVIEWS_BIND_ADDRESS: '127.0.0.1',
    });
    // Standard Spring environment overrides must also target this fixture;
    // never inherit a developer's shared datasource by accident.
    env.SPRING_DATASOURCE_URL = env.REVIEWS_DB_URL;
    env.SPRING_DATASOURCE_USERNAME = env.REVIEWS_DB_USERNAME;
    env.SPRING_DATASOURCE_PASSWORD = password;
    const windows = process.platform === 'win32';
    const result = spawnSync(windows ? 'cmd.exe' : 'bash', windows ? ['/d', '/c', 'mvnw.cmd -B -ntp verify'] : ['./mvnw', '-B', '-ntp', 'verify'],
      { cwd, env, encoding: 'utf8', timeout: 300000, maxBuffer: 20 * 1024 * 1024, windowsHide: true });
    const log = (result.stdout + '\n' + result.stderr).replaceAll(password, '[redacted]');
    writeFileSync(join(process.env.TEMP || process.env.TMPDIR || '/tmp', 'gigzlk-reviews-foundation-verify.log'), log);
    for (const line of log.split(/\r?\n/)) if (/Tests run:|BUILD SUCCESS|BUILD FAILURE|\[ERROR\]/.test(line)) console.log(line);
    assert.equal(result.status, 0, 'Maven verify must pass; sanitized log retained in temporary directory');

    const socket = createServer();
    await new Promise((resolveListen, reject) => { socket.once('error', reject); socket.listen(0, '127.0.0.1', resolveListen); });
    const port = socket.address().port;
    await new Promise(resolveClose => socket.close(resolveClose));
    env.REVIEWS_PORT = String(port);
    app = spawn('java', ['-jar', 'target/reviews-0.0.1-SNAPSHOT.jar'], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let appError;
    app.on('error', error => { appError = error; });
    // Drain logs without printing configuration, diagnostics or credentials.
    app.stdout.on('data', () => {}); app.stderr.on('data', () => {});
    ready = false;
    for (let i = 0; i < 60; i++) {
      if (appError || app.exitCode !== null) break;
      try { if ((await response(port, '/actuator/health/readiness')).status === 200) { ready = true; break; } } catch {}
      await delay(1000);
    }
    assert.ok(ready, 'Packaged Reviews application must become ready');
    assert.deepEqual(await response(port, '/actuator/health/liveness'), { status: 200, body: '{"status":"UP"}' });
    assert.equal((await response(port, '/api/v1/reviews')).status, 403);
    docker('pause', name); paused = true;
    const down = await response(port, '/actuator/health/readiness');
    assert.equal(down.status, 503); assert.equal(down.body, '{"status":"DOWN"}');
    assert.deepEqual(await response(port, '/actuator/health/liveness'), { status: 200, body: '{"status":"UP"}' });
    docker('unpause', name); paused = false;
    ready = false;
    for (let i = 0; i < 30; i++) {
      if ((await response(port, '/actuator/health/readiness')).status === 200) { ready = true; break; }
      await delay(500);
    }
    assert.ok(ready, 'Readiness must recover after database recovery');
    console.log('Packaged Reviews smoke passed: ready, business denied, database-down readiness 503, liveness 200 and recovery');
  } finally {
    try { if (paused) docker('unpause', name); }
    finally {
      try {
        if (app?.pid && app.exitCode === null && app.signalCode === null) {
          const stopped = new Promise(resolveExit => app.once('exit', resolveExit)); app.kill(); await stopped;
        }
      } finally { if (created) docker('rm', '-f', '-v', name); }
    }
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
