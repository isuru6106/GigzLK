// Disposable Learning drills only. No caller-supplied server, URL, database or dump.
'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '../..');
const MIGRATIONS = Object.freeze([
  '001_catalog.sql', '002_progress.sql', '003_assessments.sql',
  '004_badges_media.sql', '005_read_locks.sql',
]);
const SOURCE = 'gigzlk_learning_drill_source', TARGET = 'gigzlk_learning_drill_restore';
const RUNTIME = 'gigzlk_learning_read_runtime';
function parse(argv) {
  const options = { engine: 'docker', dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dry-run') options.dryRun = true;
    else if (argv[i] === '--engine' && ['docker', 'native'].includes(argv[i + 1])) options.engine = argv[++i];
    else if (argv[i] === '--pg-bin' && argv[i + 1] && path.isAbsolute(argv[i + 1])) options.pgBin = argv[++i];
    else throw Error('INVALID_ARGUMENT');
  }
  if (options.pgBin && options.engine !== 'native') throw Error('INVALID_ARGUMENT');
  return options;
}
function plan(restore) {
  return { mode: restore ? 'backup-restore' : 'migration-verification',
    databases: restore ? [SOURCE, TARGET] : [SOURCE],
    migrations: MIGRATIONS.map(name => ({ name, sha256: crypto.createHash('sha256')
      .update(fs.readFileSync(path.join(ROOT, 'services/learning/migrations', name))).digest('hex') })),
    acceptingRuntimeStarted: false, restoreAuthorityApproved: false };
}
function childEnv(extra = {}) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^PG/i.test(key)) delete env[key];
  return { ...env, ...extra };
}
function command(exe, args, input, env = childEnv()) {
  // A detached PostgreSQL server must not inherit a pipe that keeps pg_ctl's
  // synchronous caller waiting on Windows. Its diagnostics go to postgres.log.
  const control = /^pg_ctl(?:\.exe)?$/i.test(path.basename(exe));
  const output = execFileSync(exe, args, { input, env, encoding: 'utf8', timeout: 180000,
    maxBuffer: 8 * 1024 * 1024, stdio: control ? 'ignore' : ['pipe', 'pipe', 'pipe'], windowsHide: true });
  return output?.trim() ?? '';
}
async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
function safeTemp(directory) {
  const resolved = path.resolve(directory), root = path.resolve(os.tmpdir()) + path.sep;
  if (!resolved.startsWith(root) || !path.basename(resolved).startsWith('gigzlk-learning-drill-')) throw Error('UNSAFE_CLEANUP');
  return resolved;
}
async function instance(options) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gigzlk-learning-drill-'));
  const password = crypto.randomBytes(32).toString('hex');
  const runtimePassword = crypto.randomBytes(32).toString('hex');
  const name = 'member4-learning-drill-' + crypto.randomUUID().replaceAll('-', '');
  let container, started = false;
  const pgBin = options.pgBin ?? (process.platform === 'win32' ? 'C:/Program Files/PostgreSQL/17/bin' : '/usr/lib/postgresql/17/bin');
  const binary = name => path.join(pgBin, name + (process.platform === 'win32' ? '.exe' : ''));
  let port;
  const pg = (tool, args, input, user = 'postgres', secret = password) => {
    if (options.engine === 'docker') return command('docker', ['exec', '-i', '-e', 'PGPASSWORD', container,
      tool, '-h', '127.0.0.1', '-U', user, ...args], input, childEnv({ PGPASSWORD: secret }));
    return command(binary(tool), ['-h', '127.0.0.1', '-p', String(port), '-U', user, ...args], input,
      childEnv({ PGPASSWORD: secret }));
  };
  const sql = (database, input, user, secret) => pg('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-At', '-d', database], input, user, secret);
  async function cleanup() {
    let failure;
    try {
      if (container) {
        let label;
        try {
          label = command('docker', ['inspect', '--format', '{{index .Config.Labels "gigzlk.learning-drill"}}', container]);
        } catch (error) {
          // A failed run may never create anything. Only an exact not-found
          // response permits skipping removal; daemon/inspection failures deny cleanup.
          const missing = ['Error: No such object: ' + container,
            'Error response from daemon: No such container: ' + container];
          if (error.status !== 1 || !missing.includes(error.stderr?.toString().trim())) throw error;
        }
        if (label !== undefined) {
          if (label !== name) throw Error('UNSAFE_CLEANUP');
          command('docker', ['rm', '-f', '-v', container]);
        }
      }
      if (started) command(binary('pg_ctl'), ['-D', path.join(directory, 'data'), '-m', 'fast', '-w', 'stop']);
    } catch { failure = Error('CLEANUP_FAILED'); }
    // Preserve native cluster data if shutdown failed; never remove a running cluster.
    if (!failure) fs.rmSync(safeTemp(directory), { recursive: true, force: true });
    if (failure) {
      console.error('CLEANUP_FAILED: inspect owned resource', container ? name : directory);
      throw failure;
    }
  }
  try {
    if (options.engine === 'docker') {
      const endpoint = process.env.DOCKER_HOST || command('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']);
      if (!/^(npipe:|unix:)/.test(endpoint)) throw Error('LOCAL_DOCKER_REQUIRED');
      // Track ownership before run: creation can succeed even if start/CLI fails.
      container = name;
      const id = command('docker', ['run', '-d', '--pull=never', '--name', name,
        '--label', 'gigzlk.learning-drill=' + name, '-e', 'POSTGRES_PASSWORD',
        '--network', 'none', 'postgres:17-bookworm'], undefined,
      childEnv({ POSTGRES_PASSWORD: password }));
      if (!/^[0-9a-f]{64}$/.test(id)) throw Error('INVALID_CONTAINER');
      let ready = false;
      for (let attempt = 0; attempt < 60; attempt++) {
        try { sql('postgres', 'SELECT 1;'); ready = true; break; } catch { await new Promise(resolve => setTimeout(resolve, 500)); }
      }
      if (!ready) throw Error('POSTGRES_UNAVAILABLE');
    } else {
      if (!/PostgreSQL\) 17\./.test(command(binary('pg_dump'), ['--version']))) throw Error('POSTGRES_17_REQUIRED');
      const pwFile = path.join(directory, 'password');
      fs.writeFileSync(pwFile, password, { mode: 0o600, flag: 'wx' });
      command(binary('initdb'), ['-D', path.join(directory, 'data'), '-U', 'postgres', '--auth=scram-sha-256',
        '--pwfile', pwFile, '--no-locale', '-E', 'UTF8']);
      port = await freePort();
      started = true; // Cleanup also covers a partially successful pg_ctl startup.
      command(binary('pg_ctl'), ['-D', path.join(directory, 'data'), '-l', path.join(directory, 'postgres.log'),
        '-o', `-h 127.0.0.1 -p ${port}`, '-w', 'start']);
      const actual = sql('postgres', "SELECT current_setting('data_directory');");
      assert.equal(path.resolve(actual), path.resolve(directory, 'data'));
    }
    sql('postgres', `CREATE DATABASE ${SOURCE};`);
    return { directory, runtimePassword, sql, cleanup,
      nativeConnection(database, user = RUNTIME) {
        if (options.engine !== 'native' || ![SOURCE, TARGET].includes(database) || ![RUNTIME, 'postgres'].includes(user))
          throw Error('OWNED_NATIVE_CONNECTION_REQUIRED');
        return { host: '127.0.0.1', port, database, user,
          password: user === RUNTIME ? runtimePassword : password,
          ssl: false, options: '-c search_path=public -c TimeZone=UTC',
          max: 2, connectionTimeoutMillis: 2000, query_timeout: 3000, statement_timeout: 3000 };
      },
      restartNative() {
        if (options.engine !== 'native') throw Error('OWNED_NATIVE_CONNECTION_REQUIRED');
        command(binary('pg_ctl'), ['-D', path.join(directory, 'data'), '-m', 'fast', '-w', 'restart',
          '-l', path.join(directory, 'postgres.log'), '-o', `-h 127.0.0.1 -p ${port}`]);
        assert.equal(path.resolve(sql('postgres', "SELECT current_setting('data_directory');")), path.resolve(directory, 'data'));
      },
      createTarget() { sql('postgres', `CREATE DATABASE ${TARGET};`); },
      backup() {
        const file = options.engine === 'docker' ? '/tmp/learning.dump' : path.join(directory, 'learning.dump');
        pg('pg_dump', ['--format=custom', '--file', file, '--dbname', SOURCE]);
        return file;
      },
      restore(file) { pg('pg_restore', ['--exit-on-error', '--single-transaction', '--dbname', TARGET, file]); },
    };
  } catch (error) { await cleanup(); throw error; }
}
function json(db, database, query) { return JSON.parse(db.sql(database, query)); }
function snapshot(db, database) {
  const tables = json(db, database, "SELECT json_agg(tablename ORDER BY tablename) FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'learning_%';");
  assert.ok(tables.length >= 15);
  const rows = {};
  for (const table of tables) {
    assert.match(table, /^learning_[a-z_]+$/);
    const content = db.sql(database, `SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]') FROM public.${table} t;`);
    rows[table] = { count: JSON.parse(content).length, sha256: crypto.createHash('sha256').update(content).digest('hex') };
  }
  return { rows,
    constraints: json(db, database, `SELECT json_agg(row_to_json(x) ORDER BY x.name) FROM
      (SELECT conname name,convalidated valid,pg_get_constraintdef(oid) definition FROM pg_constraint WHERE connamespace='public'::regnamespace) x;`),
    indexes: json(db, database, `SELECT json_agg(row_to_json(x) ORDER BY x.name) FROM
      (SELECT c.relname name,i.indisvalid valid,pg_get_indexdef(i.indexrelid) definition FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid WHERE c.relnamespace='public'::regnamespace) x;`),
    triggers: json(db, database, `SELECT json_agg(pg_get_triggerdef(oid) ORDER BY tgname) FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN (SELECT oid FROM pg_class WHERE relnamespace='public'::regnamespace);`),
    functions: json(db, database, `SELECT json_agg(row_to_json(x) ORDER BY x.name) FROM
      (SELECT proname name,pg_get_functiondef(oid) definition,pg_get_userbyid(proowner) owner FROM pg_proc WHERE pronamespace='public'::regnamespace) x;`),
  };
}
function verify(db, database) {
  const s = snapshot(db, database);
  assert.ok(s.constraints.every(row => row.valid));
  assert.ok(s.indexes.every(row => row.valid));
  assert.ok(s.constraints.some(row => row.name === 'learning_enrolment_pkey'));
  assert.ok(s.constraints.some(row => row.definition.includes('FOREIGN KEY (course_id, published_revision)')));
  assert.ok(s.indexes.some(row => row.name === 'learning_assessment_attempt_pkey'));
  for (const name of ['learning_lock_course', 'learning_lock_enrolment']) {
    const f = s.functions.find(row => row.name === name);
    assert.equal(f?.owner, 'gigzlk_learning_lock_owner');
    assert.match(f.definition, /SECURITY DEFINER/);
    assert.match(f.definition, /SET search_path TO 'pg_catalog'/);
  }
  assert.equal(db.sql(database, `SELECT count(*) FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    WHERE p.pronamespace='public'::regnamespace AND p.proname IN ('learning_lock_course','learning_lock_enrolment')
    AND (a.grantee NOT IN (p.proowner,(SELECT oid FROM pg_roles WHERE rolname='${RUNTIME}')) OR a.privilege_type<>'EXECUTE' OR a.is_grantable);`), '0');
  assert.equal(db.sql(database, `SELECT count(*) FROM pg_roles WHERE rolname='gigzlk_learning_lock_owner' AND NOT (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls OR rolreplication);`), '1');
  assert.equal(db.sql(database, `SELECT count(*) FROM pg_tables WHERE schemaname='public' AND
    (has_any_column_privilege('${RUNTIME}',quote_ident(schemaname)||'.'||quote_ident(tablename),'INSERT') OR
     has_any_column_privilege('${RUNTIME}',quote_ident(schemaname)||'.'||quote_ident(tablename),'UPDATE') OR
     has_table_privilege('${RUNTIME}',quote_ident(schemaname)||'.'||quote_ident(tablename),'DELETE'));`), '0');
  const prefix = 'BEGIN; DO $probe$ BEGIN\n';
  const suffix = "\nRAISE EXCEPTION 'unexpected write permission'; EXCEPTION WHEN insufficient_privilege THEN NULL; END $probe$; ROLLBACK;";
  for (const write of ['UPDATE learning_course SET title=title;',
    "INSERT INTO learning_course VALUES('11111111-1111-4111-8111-111111111111',1,'DRAFT','fixture','[]',NULL,NULL);",
    'DELETE FROM learning_course;', 'CREATE TABLE forbidden_fixture(id integer);']) {
    db.sql(database, prefix + write + suffix, RUNTIME, db.runtimePassword);
  }
  db.sql(database, "BEGIN; SELECT public.learning_lock_course('11111111-1111-4111-8111-111111111111'::uuid); SELECT public.learning_lock_enrolment('11111111-1111-4111-8111-111111111111'::uuid,'22222222-2222-4222-8222-222222222222'::uuid); COMMIT;", RUNTIME, db.runtimePassword);
  return s;
}
async function run(options, restore) {
  const report = plan(restore);
  if (options.dryRun) { console.log(JSON.stringify({ ...report, dryRun: true }, null, 2)); return; }
  let db, phase = 'instance';
  try {
    db = await instance(options);
    phase = 'migration';
    assert.equal(db.sql(SOURCE, "SELECT count(*) FROM pg_tables WHERE schemaname='public';"), '0');
    db.sql(SOURCE, `REVOKE CREATE,TEMP ON DATABASE ${SOURCE} FROM PUBLIC; CREATE ROLE ${RUNTIME} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${db.runtimePassword}';`);
    for (const { name } of report.migrations) {
      db.sql(SOURCE, fs.readFileSync(path.join(ROOT, 'services/learning/migrations', name), 'utf8'));
      console.log('PASS migration ' + name);
    }
    // Synthetic, internally consistent evidence; no service or credentials seeded.
    db.sql(SOURCE, `INSERT INTO learning_course(id,revision,state,title,lessons) VALUES('11111111-1111-4111-8111-111111111111',1,'DRAFT','Synthetic drill','[]');
      INSERT INTO learning_course_version(course_id,revision,title,lessons) VALUES('11111111-1111-4111-8111-111111111111',1,'Synthetic drill','[]');
      UPDATE learning_course SET published_revision=1,state='PUBLISHED';
      INSERT INTO learning_enrolment(course_id,learner_id,published_revision) VALUES('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222',1);`);
    phase = 'source-integrity';
    const source = verify(db, SOURCE);
    console.log('PASS source integrity and restricted-role denials');
    if (restore) {
      phase = 'backup'; const file = db.backup(); console.log('PASS pg_dump custom archive');
      phase = 'restore'; db.createTarget();
      db.sql(TARGET, `REVOKE CREATE,TEMP ON DATABASE ${TARGET} FROM PUBLIC;`);
      assert.equal(db.sql(TARGET, "SELECT count(*) FROM pg_tables WHERE schemaname='public';"), '0');
      db.restore(file); console.log('PASS pg_restore clean target');
      phase = 'restored-integrity'; assert.deepEqual(verify(db, TARGET), source);
      console.log('PASS restored rows, constraints, indexes, triggers, lock functions and privileges');
    }
    console.log('PASS ' + report.mode + '; acceptingRuntimeStarted=false; restoreAuthorityApproved=false');
  } catch { throw Error('DRILL_FAILED phase=' + phase); }
  finally { if (db) { await db.cleanup(); console.log('PASS owned-resource cleanup'); } }
}
async function cli(restore) {
  try { await run(parse(process.argv.slice(2)), restore); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { MIGRATIONS, parse, plan, childEnv, safeTemp, snapshot, verify, run, cli, instance };
