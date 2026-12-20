/* eslint-disable @typescript-eslint/no-require-imports -- operator loader contract is deliberately CommonJS */
// Explicit owned-cluster test host. Not a deployable native Auth composition.
const { readFileSync, writeFileSync } = require("node:fs");
const { resolve, dirname, join } = require("node:path");
const { pathToFileURL } = require("node:url");
const { createRequire } = require("node:module");
const { generateKeyPairSync, randomBytes } = require("node:crypto");
exports.createLocalBffOptions = async (context) => {
  const config = JSON.parse(
    readFileSync(process.env.BFF_STARTUP_SMOKE_CONFIG, "utf8"),
  );
  if (
    !/^[0-9a-f]{16}$/.test(config.nonce) ||
    config.nonce !== process.env.BFF_LOCAL_HOST_ISOLATED_RUN ||
    new URL(config.url).username !== "local_e2e_bff_runtime" ||
    new URL(config.url).pathname !== "/gigzlk_bff_local"
  )
    throw Error("Owned smoke fixture required");
  writeFileSync(
    join(dirname(process.env.BFF_STARTUP_SMOKE_CONFIG), "loaded"),
    "fixture-only",
  );
  const requireApp = createRequire(resolve(config.app, "package.json")),
    { Pool } = requireApp("pg");
  const { signedControlFixture } = await import(
    pathToFileURL(resolve(config.app, "server/auth/local-control-fixture.mjs"))
      .href
  );
  const f = signedControlFixture({
    epoch: config.epoch,
    root: dirname(process.env.BFF_STARTUP_SMOKE_CONFIG),
  });
  const pool = new Pool({
    connectionString: config.url,
    max: 2,
    connectionTimeoutMillis: 1000,
    query_timeout: 1500,
    options: "-c search_path=pg_catalog,bff_phase3",
  });
  const unused = async () => {
    throw Error("Native receiver deliberately unavailable in bootstrap smoke");
  };
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return {
    pool,
    schema: context.schema,
    role: context.role,
    restore: f.control,
    restoreAudience: f.audience,
    custodyKeyId: "fixture-only",
    custodyKey: randomBytes(32),
    callerIssuer: "fixture-bff",
    serviceAudience: "fixture-auth",
    chatServiceId: "fixture-chat",
    settlementMarginMs: 50,
    proofs: context.createProofIssuer({
      commitmentKeyId: "fixture-only",
      commitmentKey: randomBytes(32),
      signingKey: privateKey,
      signingKeyId: "fixture-only",
      issuer: "fixture-bff",
      subject: "fixture-bff",
      audience: "fixture-auth",
      now: Date.now,
      assertCurrent() {
        f.control.assertRestoreCurrent(f.epoch);
      },
    }),
    receivers: {
      register: unused,
      verifyEmail: unused,
      confirmReset: unused,
      requestReset: unused,
      login: unused,
      session: unused,
    },
    admission: {
      namespace: unused,
      reserve: unused,
      consume: unused,
      requirePayload: unused,
    },
    assertion: unused,
    requireReceiver: unused,
    ingress: unused,
    business: unused,
    async close() {
      await pool.end();
      f.dispose();
    },
  };
};
