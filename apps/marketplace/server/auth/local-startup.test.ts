import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import {
  createLocalBffStartup,
  type LocalBffStartupOptions,
} from "./local-startup.ts";
import { register } from "../../instrumentation.ts";
const processEnv: Record<string, string | undefined> = process.env,
  previous = { ...processEnv };
test.after(() => {
  for (const key of [
    "NODE_ENV",
    "NEXT_RUNTIME",
    "BFF_PHASE3_ENABLED",
    "BFF_PHASE3_PROFILE",
    "MARKETPLACE_BFF_ORIGIN",
    "BFF_PHASE3_HOST_MODULE",
  ]) {
    if (previous[key] === undefined) delete processEnv[key];
    else processEnv[key] = previous[key];
  }
});
const env = () => ({
  NODE_ENV: "development",
  BFF_PHASE3_ENABLED: "true",
  BFF_PHASE3_PROFILE: "LOCAL_REVIEWED_V1",
  MARKETPLACE_BFF_ORIGIN: "https://localhost:18444",
  BFF_PHASE3_HOST_MODULE: resolve("operator-host.cjs"),
});
const unused = async () => {
  throw Error("Unused fixture binding");
};
function fixture() {
  processEnv.NODE_ENV = "development";
  let loads = 0,
    installs = 0,
    closed = 0;
  const options = {
    pool: { connect: unused },
    schema: "bff_phase3",
    role: "local_e2e_bff_runtime",
    restore: {
      epoch: "11111111-1111-4111-8111-111111111111",
      read() {
        throw Error();
      },
      assertRestoreCurrent() {},
    },
    custodyKey: Buffer.alloc(32, 7),
    custodyKeyId: "fixture-only",
    restoreAudience: "fixture-control",
    callerIssuer: "fixture-bff",
    serviceAudience: "fixture-auth",
    chatServiceId: "fixture-chat",
    proofs: {
      issue() {
        throw Error();
      },
    },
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
    settlementMarginMs: 50,
    async close() {
      closed++;
    },
  } as unknown as LocalBffStartupOptions;
  const configuration: Record<string, string | undefined> = env();
  let loaded: unknown = { createLocalBffOptions: () => options };
  const host = {} as Exclude<
    Awaited<
      ReturnType<typeof import("./local-host.ts").installLocalAcceptingBffHost>
    >,
    undefined
  >;
  const start = createLocalBffStartup(
    {
      async load(file) {
        loads++;
        assert.equal(file, configuration.BFF_PHASE3_HOST_MODULE);
        return loaded;
      },
      async install(value) {
        installs++;
        assert.equal(value, options);
        return host;
      },
    },
    () => configuration,
  );
  return {
    options,
    configuration,
    start,
    host,
    setLoaded: (value: unknown) => {
      loaded = value;
    },
    calls: () => ({ loads, installs, closed }),
  };
}
test("default and malformed startup never load a host or call the installer", async () => {
  for (const enabled of [undefined, "false"]) {
    const f = fixture();
    f.configuration.BFF_PHASE3_ENABLED = enabled;
    assert.equal(await f.start(), undefined);
    assert.deepEqual(f.calls(), { loads: 0, installs: 0, closed: 0 });
  }
  for (const change of [
    { NODE_ENV: "production" },
    { NODE_ENV: "test" },
    { MARKETPLACE_BFF_ORIGIN: "http://localhost:3000" },
    { BFF_PHASE3_PROFILE: undefined },
    { BFF_PHASE3_ENABLED: "1" },
    { BFF_PHASE3_HOST_MODULE: undefined },
    { BFF_PHASE3_HOST_MODULE: "relative.cjs" },
    { BFF_PHASE3_HOST_MODULE: resolve("operator.ts") },
  ]) {
    const f = fixture();
    Object.assign(f.configuration, change);
    await assert.rejects(f.start());
    assert.equal(f.calls().loads, 0);
    assert.equal(f.calls().installs, 0);
  }
});
test("network, device, traversal and mismatched-extension paths reject with zero loader calls", async (t) => {
  const paths = [
    String.raw`\\server\share\host.cjs`,
    "//server/share/host.cjs",
    String.raw`\\?\C:\host.cjs`,
    String.raw`\\.\pipe\host.cjs`,
    "//?/C:/host.cjs",
    "//./pipe/host.cjs",
    String.raw`\/server/share/host.cjs`,
    String.raw`/\server/share/host.cjs`,
    String.raw`..\host.cjs`,
    "/safe/../host.cjs",
    String.raw`C:\safe\..\host.cjs`,
    String.raw`/safe\..\host.cjs`,
    String.raw`C:/safe/../host.cjs`,
    "/safe/./../host.cjs",
    resolve("host.mjs"),
    resolve("host.CJS"),
    resolve("host.cjs.txt"),
    resolve("host.cjs") + "\0",
  ];
  for (const [index, path] of paths.entries())
    await t.test(`invalid module path ${index + 1}`, async () => {
      const f = fixture();
      f.configuration.BFF_PHASE3_HOST_MODULE = path;
      await assert.rejects(
        f.start(),
        /Explicit absolute local BFF host module required/,
      );
      assert.deepEqual(f.calls(), { loads: 0, installs: 0, closed: 0 });
    });
});
test("native local js and cjs absolute paths still reach the loader", async () => {
  for (const extension of ["js", "cjs"]) {
    const f = fixture();
    f.configuration.BFF_PHASE3_HOST_MODULE = resolve(
      `operator-host.${extension}`,
    );
    assert.equal(await f.start(), f.host);
    assert.equal(f.calls().loads, 1);
  }
});
test("missing/incomplete native bindings and noncanonical roles never reach installation", async () => {
  for (const change of [
    undefined,
    { business: undefined },
    { receivers: undefined },
    { admission: undefined },
    { restore: undefined },
    { role: "owner" },
    { schema: "public" },
    { custodyKey: undefined },
    { proofs: undefined },
    { requireReceiver: undefined },
  ]) {
    const f = fixture();
    f.setLoaded(
      change
        ? { createLocalBffOptions: () => ({ ...f.options, ...change }) }
        : {},
    );
    await assert.rejects(f.start(), /Local BFF startup unavailable/);
    assert.equal(f.calls().installs, 0);
  }
});
test("opt-in startup awaits the configured factory and installs its exact bindings once", async () => {
  const f = fixture();
  f.setLoaded({
    async createLocalBffOptions(context: Record<string, unknown>) {
      assert.ok(Object.isFrozen(context));
      assert.equal(context.role, "local_e2e_bff_runtime");
      assert.equal(context.origin, "https://localhost:18444");
      assert.equal(typeof context.createProofIssuer, "function");
      return f.options;
    },
  });
  assert.deepEqual(await Promise.all([f.start(), f.start()]), [f.host, f.host]);
  assert.equal(await f.start(), f.host);
  assert.deepEqual(f.calls(), { loads: 1, installs: 1, closed: 0 });
  f.configuration.BFF_PHASE3_HOST_MODULE = resolve("replacement.cjs");
  await assert.rejects(f.start(), /replacement denied/);
});
test("failed installation stays latched, cleans owned resources and never reveals native errors", async () => {
  const f = fixture();
  let calls = 0;
  const start = createLocalBffStartup(
    {
      async load() {
        return { createLocalBffOptions: () => f.options };
      },
      async install() {
        calls++;
        throw Error("credential-should-not-be-disclosed");
      },
    },
    () => f.configuration,
  );
  for (let i = 0; i < 2; i++)
    await assert.rejects(start(), { message: "Local BFF startup unavailable" });
  assert.equal(calls, 1);
  assert.equal(f.calls().closed, 1);
});
test("opt-in revoked while the factory waits cannot install a late host", async () => {
  const f = fixture();
  f.setLoaded({
    async createLocalBffOptions() {
      f.configuration.BFF_PHASE3_ENABLED = "false";
      return f.options;
    },
  });
  await assert.rejects(f.start());
  assert.equal(f.calls().installs, 0);
  assert.equal(f.calls().closed, 1);
});
test("actual production process cannot be bypassed by a development configuration argument", async () => {
  const f = fixture();
  processEnv.NODE_ENV = "production";
  await assert.rejects(f.start());
  assert.equal(f.calls().loads, 0);
  processEnv.NODE_ENV = "development";
});
test("normal instrumentation skips non-Node and production startup; disabled development installs nothing", async () => {
  processEnv.NEXT_RUNTIME = "edge";
  processEnv.NODE_ENV = "development";
  await register();
  processEnv.NEXT_RUNTIME = "nodejs";
  processEnv.NODE_ENV = "production";
  await register();
  processEnv.NODE_ENV = "development";
  delete processEnv.BFF_PHASE3_ENABLED;
  await register();
});
