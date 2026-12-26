'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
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
