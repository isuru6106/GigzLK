'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const vm = require('node:vm');
const { parse, plan, childEnv, safeTemp } = require('./learning-drill-support.cjs');

test('plans preserve exact migration order and fingerprint existing files', () => {
  const p = plan(true);
  assert.deepEqual(p.migrations.map(m => m.name), ['001_catalog.sql', '002_progress.sql',
    '003_assessments.sql', '004_badges_media.sql', '005_read_locks.sql']);
  for (const m of p.migrations) assert.match(m.sha256, /^[a-f0-9]{64}$/);
  assert.equal(p.restoreAuthorityApproved, false);
  assert.equal(p.acceptingRuntimeStarted, false);
});
test('both CLI dry runs produce JSON without invoking a database engine', () => {
  for (const script of ['verify-learning-migrations.cjs', 'drill-learning-backup-restore.cjs']) {
    const r = spawnSync(process.execPath, [path.join(__dirname, script), '--dry-run'],
      { encoding: 'utf8', env: { ...process.env, PATH: '' } });
    assert.equal(r.status, 0, r.stderr);
    const output = JSON.parse(r.stdout);
    assert.equal(output.dryRun, true);
    assert.equal(output.migrations.length, 5);
    assert.equal(output.databases.length, script.startsWith('verify') ? 1 : 2);
  }
});
test('external database, dump and malformed CLI inputs cannot be accepted', () => {
  for (const args of [['--database-url', 'postgres://shared'], ['--host', 'shared'],
    ['--source', 'shared'], ['--target', 'shared'], ['--dump', 'existing.dump'],
    ['--engine', 'unknown'], ['--pg-bin', '../bin'], ['--pg-bin', os.tmpdir()],
    ['--engine'], ['--unknown']]) assert.throws(() => parse(args), /INVALID_ARGUMENT/);
  assert.deepEqual(parse(['--engine', 'native', '--pg-bin', os.tmpdir(), '--dry-run']),
    { engine: 'native', pgBin: os.tmpdir(), dryRun: true });
});
test('inherited PostgreSQL connection configuration cannot redirect the drill', () => {
  const saved = {};
  for (const key of ['PGHOST', 'PGPORT', 'PGSERVICE', 'PGOPTIONS', 'PGPASSWORD', 'PGPASSFILE']) {
    saved[key] = process.env[key]; process.env[key] = 'untrusted-test-value';
  }
  try {
    const env = childEnv({ PGPASSWORD: 'ephemeral-test-placeholder' });
    assert.deepEqual(Object.keys(env).filter(k => /^PG/i.test(k)), ['PGPASSWORD']);
    assert.equal(env.PGPASSWORD, 'ephemeral-test-placeholder');
    assert.equal(process.env.PGHOST, 'untrusted-test-value');
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
test('recursive cleanup rejects unrelated paths', () => {
  assert.equal(safeTemp(path.join(os.tmpdir(), 'gigzlk-learning-drill-test')),
    path.resolve(os.tmpdir(), 'gigzlk-learning-drill-test'));
  for (const target of [os.tmpdir(), __dirname, path.join(os.tmpdir(), 'other-test'),
    path.join(os.tmpdir(), 'gigzlk-learning-drill-test', '..')]) {
    assert.throws(() => safeTemp(target), /UNSAFE_CLEANUP/);
  }
});

// Exercise the real startup/catch/cleanup path without a daemon or real resources.
function failedDockerStart({ mismatch = false, missing = false, inspectFailure = false, timeout = false } = {}) {
  const calls = [], removals = [], errors = [];
  let name;
  const fakeFs = { ...fs,
    mkdtempSync: () => path.join(os.tmpdir(), 'gigzlk-learning-drill-unit'),
    rmSync: target => removals.push(target),
  };
  const execFileSync = (exe, args) => {
    assert.equal(exe, 'docker');
    calls.push([...args]);
    if (args[0] === 'context') return 'unix:///test-only-docker.sock';
    if (args[0] === 'run') {
      name = args[args.indexOf('--name') + 1];
      assert.match(name, /^member4-learning-drill-[a-f0-9]{32}$/);
      assert.equal(args[args.indexOf('--label') + 1], 'gigzlk.learning-drill=' + name);
      throw Object.assign(Error('simulated failed start after creation'), timeout
        ? { code: 'ETIMEDOUT' } : { status: 125 });
    }
    if (args[0] === 'inspect') {
      assert.equal(args.at(-1), name);
      assert.equal(args[2], '{{index .Config.Labels "gigzlk.learning-drill"}}');
      if (missing || inspectFailure) throw Object.assign(Error('inspection failure'), {
        status: 1, stderr: Buffer.from(missing ? 'Error: No such object: ' + name : 'daemon unavailable'),
      });
      return mismatch ? 'another-run' : name;
    }
    assert.deepEqual([...args], ['rm', '-f', '-v', name]);
    return name;
  };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'learning-drill-support.cjs'), 'utf8'), {
    module, __dirname, process: { env: {} }, Buffer,
    console: { log() {}, error: (...args) => errors.push(args) },
    require: id => id === 'node:child_process' ? { execFileSync }
      : id === 'node:fs' ? fakeFs : require(id),
  });
  return { run: () => module.exports.run({ engine: 'docker' }, false), calls, removals, errors };
}
for (const timeout of [false, true]) {
  test(`failed Docker ${timeout ? 'timeout' : 'startup'} removes only the labelled predetermined name`, async () => {
    const fixture = failedDockerStart({ timeout });
    await assert.rejects(fixture.run(), /DRILL_FAILED phase=instance/);
    assert.deepEqual(fixture.calls.map(args => args[0]), ['context', 'run', 'inspect', 'rm']);
    assert.equal(fixture.removals.length, 1);
    assert.equal(fixture.errors.length, 0);
  });
}
test('failed Docker startup refuses removal on an ownership-label mismatch', async () => {
  const fixture = failedDockerStart({ mismatch: true });
  await assert.rejects(fixture.run(), /DRILL_FAILED phase=instance/);
  assert.deepEqual(fixture.calls.map(args => args[0]), ['context', 'run', 'inspect']);
  assert.equal(fixture.removals.length, 0);
  assert.equal(fixture.errors[0][0], 'CLEANUP_FAILED: inspect owned resource');
});
test('not-created Docker container needs no removal, but inspection failure stays fail-closed', async () => {
  for (const missing of [true, false]) {
    const fixture = failedDockerStart({ missing, inspectFailure: !missing });
    await assert.rejects(fixture.run(), /DRILL_FAILED phase=instance/);
    assert.deepEqual(fixture.calls.map(args => args[0]), ['context', 'run', 'inspect']);
    assert.equal(fixture.removals.length, missing ? 1 : 0);
    assert.equal(fixture.errors.length, missing ? 0 : 1);
  }
});
