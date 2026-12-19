import test from "node:test";
import assert from "node:assert/strict";
import {
  installLocalAcceptingBffHost,
  createLocalAcceptingBffHost,
} from "./local-host.ts";
import type { LocalHostOptions } from "./local-host-contract.ts";
import {
  LocalBffCustody,
  readLocalCookie,
  opaqueSelector,
} from "./local-custody.ts";
import { signedControlFixture } from "./local-control-fixture.mjs";
import type { Pool } from "pg";
const env: Record<string, string | undefined> = process.env,
  original = { ...env };
test.after(() => {
  for (const key of [
    "NODE_ENV",
    "BFF_PHASE3_ENABLED",
    "BFF_PHASE3_PROFILE",
    "MARKETPLACE_BFF_ORIGIN",
  ]) {
    if (original[key] === undefined) delete env[key];
    else env[key] = original[key];
  }
});
const enable = () =>
  Object.assign(env, {
    NODE_ENV: "development",
    BFF_PHASE3_ENABLED: "true",
    BFF_PHASE3_PROFILE: "LOCAL_REVIEWED_V1",
    MARKETPLACE_BFF_ORIGIN: "https://localhost:18444",
  });
test("local host remains absent without opt-in; production/test and incomplete bindings reject", async () => {
  delete env.BFF_PHASE3_ENABLED;
  assert.equal(await installLocalAcceptingBffHost(), undefined);
  enable();
  await assert.rejects(installLocalAcceptingBffHost());
  for (const mode of ["production", "test"]) {
    env.NODE_ENV = mode;
    await assert.rejects(installLocalAcceptingBffHost({} as LocalHostOptions));
  }
  enable();
  await assert.rejects(createLocalAcceptingBffHost({} as LocalHostOptions));
});
test("actual #354 signed restore source rejects absent, revoked, stale and wrong-epoch evidence", () => {
  enable();
  const f = signedControlFixture();
  try {
    const store = new LocalBffCustody({} as Pool, {
      restore: f.control,
      restoreAudience: f.audience,
      custodyKeyId: "test-only",
      custodyKey: Buffer.alloc(32, 7),
      callerIssuer: "bff",
      serviceAudience: "auth-private",
      settlementMarginMs: 50,
    });
    store.assertCurrent();
    for (const override of [
      { enabled: false },
      { epoch: "11111111-1111-4111-8111-111111111111" },
      { expiresAt: Date.now() - 1 },
      { audience: "other" },
    ]) {
      f.publish(override);
      assert.throws(store.assertCurrent);
    }
    f.publish();
    store.assertCurrent();
    f.remove();
    assert.throws(store.assertCurrent);
  } finally {
    f.dispose();
  }
});
test("cookie parser rejects duplicate, malformed and oversized custody selectors", () => {
  const selector = opaqueSelector(),
    request = (cookie: string) =>
      new Request("https://localhost:18444", { headers: { cookie } });
  assert.equal(
    readLocalCookie(request("gigzlk-session=" + selector), "gigzlk-session"),
    selector,
  );
  for (const value of [
    "gigzlk-session=bad",
    "gigzlk-session=" + selector + "; gigzlk-session=" + selector,
    "x=".padEnd(8193, "x"),
  ])
    assert.throws(() => readLocalCookie(request(value), "gigzlk-session"));
});
