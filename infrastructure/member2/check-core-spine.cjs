// Owns every resource it starts. No shared URL, existing container, volume reset,
// accepting production identity or topic registration is consumed.
const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { randomBytes } = require("node:crypto");
const { mkdtempSync, writeFileSync, existsSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve, dirname } = require("node:path");
const net = require("node:net");
const { Pool } = require("../../services/marketplace/node_modules/pg");
const {
  Kafka,
  logLevel,
} = require("../../services/marketplace/node_modules/kafkajs");
const run = promisify(execFile),
  root = resolve(__dirname, "../.."),
  nonce = randomBytes(8).toString("hex");
const containers = [],
  directory = mkdtempSync(join(tmpdir(), "gigzlk-member2-core-")),
  password = randomBytes(24).toString("hex");
let admin,
  stage = "owned fixture initialization";
const env = { ...process.env, NODE_ENV: 'test', CORE_SPINE_RUNTIME_PROFILE: 'DISABLED' };
for (const key of Object.keys(env)) if (/^(AUTH_|USER_|CONTRACT_|MARKETPLACE_|JNP_)/.test(key)) delete env[key];
async function cmd(file, args, opts = {}) {
  return run(file, args, {
    cwd: root,
    timeout: 240000,
    maxBuffer: 8_000_000,
    windowsHide: true,
    ...opts,
  });
}
async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
async function waitFor(check) {
  const end = Date.now() + 120000;
  for (;;) {
    try {
      await check();
      return;
    } catch {
      if (Date.now() >= end) throw Error("Owned fixture readiness deadline");
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}
async function npm(service, args) {
  stage = service + " " + args.join(" ");
  const file = [process.env.npm_execpath,
    join(dirname(process.execPath),'node_modules/npm/bin/npm-cli.js'),
    resolve(dirname(process.execPath),'../lib/node_modules/npm/bin/npm-cli.js')].find(value=>value&&existsSync(value));
  if(!file)throw Error('Installed npm CLI unavailable');
  const result = await cmd(process.execPath, [file, ...args], {
    cwd: join(root, "services", service),
    env,
  });
  writeFileSync(
    join(
      directory,
      service + "-" + args.join("-").replaceAll(":", "_") + ".log",
    ),
    result.stdout + result.stderr,
  );
  const lines = (result.stdout + result.stderr)
    .split(/\r?\n/)
    .filter((l) =>
      /^(?:# |ℹ )(?:tests|suites|pass|fail|skipped)|^Test Suites:|^Tests:/.test(
        l,
      ),
    );
  console.log("PASS " + stage + " " + lines.join(" | "));
}
async function nodeScript(service, file, args = [], overrides = {}) {
  stage = service + " " + file;
  const result = await cmd(process.execPath, [...args, file], {
    cwd: join(root, "services", service),
    env: { ...env, ...overrides },
  });
  writeFileSync(
    join(directory, service + "-" + file.replaceAll("/", "_") + ".log"),
    result.stdout + result.stderr,
  );
  const lines = (result.stdout + result.stderr)
    .split(/\r?\n/)
    .filter((l) => /^(?:# |ℹ )(?:tests|pass|fail|skipped)/.test(l));
  console.log("PASS " + stage + " " + lines.join(" | "));
}
async function main() {
  try {
    const pg = "m2-core-pg-" + nonce;
    await cmd("docker", [
      "run",
      "-d",
      "--name",
      pg,
      "-e",
      "POSTGRES_USER=owned",
      "-e",
      "POSTGRES_PASSWORD=" + password,
      "-e",
      "POSTGRES_DB=postgres",
      "-p",
      "127.0.0.1::5432",
      "postgres:17-bookworm",
    ]);
    containers.push(pg);
    const port = Number(
      (await cmd("docker", ["port", pg, "5432/tcp"])).stdout
        .trim()
        .split(":")
        .at(-1),
    );
    assert.ok(port > 0);
    const base = new URL("postgresql://owned@127.0.0.1:" + port + "/postgres");
    base.password = password;
    admin = new Pool({ connectionString: base.href, max: 2 });
    await waitFor(() => admin.query("SELECT 1"));
    const databases = {
      DATABASE_URL: "gigzlk_auth_ci",
      USER_TEST_DATABASE_URL: "gigzlk_user_test",
      USER_RUNTIME_TEST_DATABASE_URL: "gigzlk_user_runtime_test",
      MARKETPLACE_TEST_DATABASE_URL: "gigzlk_marketplace_test",
      MARKETPLACE_RUNTIME_TEST_DATABASE_URL: "gigzlk_marketplace_runtime_test",
      CONTRACT_TEST_DATABASE_URL: "gigzlk_contract_transport_test",
      CONTRACT_RUNTIME_TEST_DATABASE_URL: "gigzlk_contract_runtime_test",
      CONTRACT_OFFER_TEST_DATABASE_URL: "gigzlk_contract_test",
      MEMBER2_ISOLATION_ADMIN_DATABASE_URL: "gigzlk_member2_isolation_test",
    };
    for (const [key, name] of Object.entries(databases)) {
      await admin.query("CREATE DATABASE " + name);
      const u = new URL(base);
      u.pathname = "/" + name;
      env[key] = u.href;
    }
    if (process.argv.includes('--public-jobs-regression-only')) {
      await nodeScript('marketplace','test/anonymous-jobs.cjs',['--test']);
      return;
    }
    if (process.argv.includes('--anonymous-jobs-only')) {
      await npm('marketplace',['test']);
      await npm('marketplace',['run','test:runtime']);
      console.log('PASS focused Marketplace PostgreSQL/HTTP including anonymous reads; other services not rerun');
      return;
    }
    if (process.argv.includes('--cross-service-contracts-only')) {
      if (process.argv.includes('--http-handoff-only')) {
        await nodeScript('marketplace','test/contract-http-handoff.cjs',['--test']);
        console.log('PASS candidate HTTP handoff and read transport fixtures; no reviewed live authority claimed');
        return;
      }
      if (process.argv.includes('--contract-only')) {
        await npm('contract',['test']);
        console.log('PASS focused Contract unit/HTTP/PostgreSQL scope and acceptance checks only');
        return;
      }
      if (!process.argv.includes('--handoff-only')) {
      await npm('contract',['test']);
      await npm('marketplace',['test']);
      await npm('auth',['exec','--','prisma','migrate','deploy']);
      await nodeScript('auth','scripts/check-operations-session-http.cjs');
      await nodeScript('marketplace','test/service-assertion-auth.cjs',['--test']);
      await nodeScript('marketplace','test/reviewed-runtime-integration.cjs',['--test']);
      }
      const overrides = {};
      for (const key of ['MARKETPLACE_TEST_DATABASE_URL','CONTRACT_TEST_DATABASE_URL']) {
        const u = new URL(key === 'CONTRACT_TEST_DATABASE_URL' ? env.CONTRACT_OFFER_TEST_DATABASE_URL : env[key]);
        const schema = 'handoff_' + randomBytes(8).toString('hex'), p = new Pool({connectionString:u.href,max:1});
        try { await p.query('CREATE SCHEMA '+schema); } finally { await p.end(); }
        u.searchParams.set('options','-c search_path='+schema); overrides[key]=u.href;
      }
      await nodeScript('marketplace','test/offer-contract-integration.cjs',['--test'],overrides);
      console.log(process.argv.includes('--handoff-only') ? 'PASS focused existing handoff integration only; other suites not rerun' : 'PASS focused Contract scope/internal acceptance and existing cross-service HTTP checks; no Kafka worker or new pending transport activated');
      return;
    }
    const kafkaPort = await freePort(),
      broker = "127.0.0.1:" + kafkaPort,
      kafkaName = "m2-core-kafka-" + nonce;
    const settings = {
      CLUSTER_ID: "o7B8IiNhS2yOY5Pm98AwmQ",
      KAFKA_NODE_ID: "1",
      KAFKA_PROCESS_ROLES: "broker,controller",
      KAFKA_LISTENERS: "PLAINTEXT://:9092,CONTROLLER://:9093",
      KAFKA_ADVERTISED_LISTENERS: "PLAINTEXT://" + broker,
      KAFKA_LISTENER_SECURITY_PROTOCOL_MAP:
        "CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT",
      KAFKA_CONTROLLER_LISTENER_NAMES: "CONTROLLER",
      KAFKA_CONTROLLER_QUORUM_VOTERS: "1@localhost:9093",
      KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR: "1",
      KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR: "1",
      KAFKA_TRANSACTION_STATE_LOG_MIN_ISR: "1",
      KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS: "0",
      KAFKA_AUTO_CREATE_TOPICS_ENABLE: "false",
      KAFKA_HEAP_OPTS: "-Xms256m -Xmx512m",
    };
    await cmd("docker", [
      "run",
      "-d",
      "--name",
      kafkaName,
      "-p",
      "127.0.0.1:" + kafkaPort + ":9092",
      ...Object.entries(settings).flatMap(([k, v]) => ["-e", k + "=" + v]),
      "apache/kafka:4.3.1",
    ]);
    containers.push(kafkaName);
    await waitFor(async () => {
      const probe = new Kafka({
        clientId: "owned-ready",
        brokers: [broker],
        logLevel: logLevel.NOTHING,
        retry: { retries: 0 },
        connectionTimeout: 1000,
        requestTimeout: 1000,
      }).admin();
      try {
        await probe.connect();
        await probe.listTopics();
      } finally {
        await probe.disconnect().catch(() => {});
      }
    });
    const fixtureFile = join(directory, "fixture.json");
    writeFileSync(
      fixtureFile,
      JSON.stringify({
        kind: "MEMBER2_OWNED_CORE_SPINE",
        nonce,
        broker,
        containers,
      }),
      { flag: "wx" },
    );
    env.CORE_SPINE_FIXTURE_FILE = fixtureFile;
    if (!process.argv.includes("--kafka-only"))
      for (const service of ["user", "marketplace", "contract"]) {
        await npm(service, ["test"]);
        if (process.argv.includes("--skip-runtime-tests")) console.log("SKIP " + service + " runtime suite (explicit focused run; not counted as passing)");
        else await npm(service, ["run", "test:runtime"]);
      }
    await npm("marketplace", ["run", "test:kafka"]);
    if (!process.argv.includes("--kafka-only")) {
      await npm("auth", ["exec", "--", "prisma", "migrate", "deploy"]);
      for (const file of [
        "check-operations-session-http.cjs",
        "check-auth-admission.cjs",
        "check-auth-activation-retention.cjs",
        "check-auth-activation-races.cjs",
        "check-auth-admission-maintenance.cjs",
        "check-auth-admission-epoch-race.cjs",
      ])
        await nodeScript("auth", "scripts/" + file);
      await nodeScript("marketplace", "test/service-assertion-auth.cjs", [
        "--test",
      ]);
      await nodeScript("marketplace", "test/reviewed-runtime-integration.cjs", ["--test"]);
      for (const file of [
        "user-profile-integration.cjs",
        "offer-contract-integration.cjs",
      ]) {
        const overrides = {};
        for (const key of file === "user-profile-integration.cjs"
          ? ["USER_TEST_DATABASE_URL"]
          : ["MARKETPLACE_TEST_DATABASE_URL", "CONTRACT_TEST_DATABASE_URL"]) {
          const u = new URL(
            key === "CONTRACT_TEST_DATABASE_URL"
              ? env.CONTRACT_OFFER_TEST_DATABASE_URL
              : env[key],
          );
          const schema = "integration_" + randomBytes(8).toString("hex"),
            p = new Pool({ connectionString: u.href, max: 1 });
          try {
            await p.query("CREATE SCHEMA " + schema);
          } finally {
            await p.end();
          }
          u.searchParams.set("options", "-c search_path=" + schema);
          overrides[key] = u.href;
        }
        await nodeScript("marketplace", "test/" + file, ["--test"], overrides);
      }
    }
    stage = "independent database roles";
    const isolation = await cmd(
      process.execPath,
      ["infrastructure/member2/check-database-isolation.cjs"],
      { env },
    );
    writeFileSync(
      join(directory, "roles.log"),
      isolation.stdout + isolation.stderr,
    );
    console.log("PASS independent database role isolation");
    console.log(
      process.argv.includes("--skip-runtime-tests") ? "PASS focused owned PostgreSQL/HTTP/Kafka; runtime suites explicitly skipped, gates remain denying" : "PASS owned Core Spine PostgreSQL/HTTP/Kafka suites; normal/production gates remain denying",
    );
  } catch (error) {
    writeFileSync(
      join(directory, "failure.log"),
      String(error.stdout ?? "") + String(error.stderr ?? ""),
    );
    console.error(
      "FAIL " +
        stage +
        "; diagnostic retained in owned fixture directory; no credentials printed",
    );
    process.exitCode = 1;
  } finally {
    if (admin) await admin.end();
    for (const name of containers.reverse())
      await cmd("docker", ["stop", name]).catch(() => {});
    console.log("Owned evidence directory: " + directory);
  }
}
main();
