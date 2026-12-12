const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");
const { Pool } = require("pg");
const { runtimeConfig } = require("../dist/runtime-config");
const { createUserApp } = require("../dist/runtime");
const { applyMigrations } = require("../dist/migrations");
test("User runtime opt-in requires current owner authority and persists exact account profiles", async () => {
  const url = new URL(process.env.USER_TEST_DATABASE_URL);
  assert.equal(url.pathname, "/gigzlk_user_test");
  const admin = new Pool({ connectionString: url.href }),
    schema = "core_user_" + randomUUID().replaceAll("-", "");
  await admin.query("CREATE SCHEMA " + schema);
  url.searchParams.set("options", "-c search_path=" + schema);
  const config = runtimeConfig({
    USER_DATABASE_URL: url.href,
    CORE_SPINE_RUNTIME_PROFILE: "REVIEWED_NON_PRODUCTION",
  });
  await applyMigrations(config.database);
  await assert.rejects(() => createUserApp(config));
  assert.throws(() =>
    runtimeConfig({
      USER_DATABASE_URL: url.href,
      NODE_ENV: "production",
      CORE_SPINE_RUNTIME_PROFILE: "REVIEWED_NON_PRODUCTION",
    }),
  );
  const account = randomUUID();
  let allowed = true,
    app;
  try {
    app = await createUserApp(config, {
      assertCurrent() {
        if (!allowed) throw Error("Revoked");
      },
      create() {
        return {
          async authenticate(request) {
            if (request.headers.authorization !== "fixture-owned-session")
              throw Error("Unverified");
            return { accountId: account, audience: "MARKETPLACE" };
          },
          async requireEligibilityRead() {
            throw Error("No service grant");
          },
        };
      },
    }); // Synthetic Auth only; real profile SQL/HTTP.
    await app.listen(0, "127.0.0.1");
    const endpoint =
      (await app.getUrl()) + "/internal/v1/users/me/profiles/PUBLISHER";
    const response = await fetch(endpoint, {
      method: "PUT",
      headers: {
        Authorization: "fixture-owned-session",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        expectedRevision: 0,
        displayName: "Owned fixture",
        biography: "No personal data",
        state: "ACTIVE",
        discoverable: false,
      }),
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).accountId, account);
    assert.equal(
      (
        await fetch(endpoint, {
          headers: { Authorization: "fixture-owned-session" },
        })
      ).status,
      200,
    );
    allowed = false;
    assert.equal(
      (
        await fetch(endpoint, {
          headers: { Authorization: "fixture-owned-session" },
        })
      ).status,
      503,
    );
  } finally {
    if (app) await app.close();
    await admin.end();
  }
});
