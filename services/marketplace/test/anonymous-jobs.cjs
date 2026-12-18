const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");
const { Pool } = require("pg");
const { applyMigrations } = require("../dist/migrations");
const { runtimeConfig } = require("../dist/runtime-config");
const { createMarketplaceApp } = require("../dist/runtime");
test("anonymous OPEN-job HTTP reads are isolated from private fields and all writes", async (t) => {
  const u = new URL(process.env.MARKETPLACE_TEST_DATABASE_URL);
  assert.equal(u.pathname, "/gigzlk_marketplace_test");
  const admin = new Pool({ connectionString: u.href }),
    schema = "public_jobs_" + randomUUID().replaceAll("-", "");
  await admin.query("CREATE SCHEMA " + schema);
  u.searchParams.set("options", "-c search_path=" + schema);
  const pool = new Pool({ connectionString: u.href });
  let app, disabled;
  try {
    await applyMigrations({ connectionString: u.href });
    await pool.query(
      "UPDATE marketplace_event_control SET enabled=true,retained_record_limit=100 WHERE id=true",
    ); // Owned fixture seeding only; disabled before serving reads.
    const publisher = randomUUID(),
      ids = [
        "00000000-0000-4000-8000-000000000001",
        "00000000-0000-4000-8000-000000000002",
        "00000000-0000-4000-8000-000000000003",
      ];
    for (let i = 0; i < 3; i++)
      await pool.query(
        "INSERT INTO marketplace_job(id,request_id,publisher_id,title,description,budget_minor,state,revision,original_title,original_description,original_budget_minor) VALUES($1,$1,$2,$3,'Public description',1000,$4,1,$3,'Public description',1000)",
        [
          ids[i],
          publisher,
          i === 0 ? "100%_design" : "Design",
          i === 2 ? "CLOSED" : "OPEN",
        ],
      );
    await pool.query(
      "UPDATE marketplace_event_control SET enabled=false WHERE id=true",
    );
    const env = {
      MARKETPLACE_DATABASE_URL: u.href,
      PORT: "3012",
      MARKETPLACE_ANONYMOUS_JOBS_ENABLED: "true",
    };
    app = await createMarketplaceApp(runtimeConfig(env));
    await app.listen(0, "127.0.0.1");
    const base = await app.getUrl();
    const get = (p) => fetch(base + p);
    const route = "/public/v1/marketplace/jobs";
    await t.test(
      "safe fields, literal search and canonical pagination",
      async () => {
        const r = await get(route + "?limit=1");
        assert.equal(r.status, 200);
        assert.equal(r.headers.get("cache-control"), "no-store");
        const page = await r.json();
        assert.equal(page.nextCursor, ids[0]);
        assert.deepEqual(Object.keys(page.items[0]).sort(), [
          "budgetMinor",
          "description",
          "id",
          "publishedAt",
          "revision",
          "state",
          "title",
        ]);
        assert.ok(!JSON.stringify(page).includes(publisher));
        const next = await (await get(route + "?after=" + ids[0])).json();
        assert.deepEqual(
          next.items.map((x) => x.id),
          [ids[1]],
        );
        const search = await (
          await get(route + "?q=" + encodeURIComponent("%_"))
        ).json();
        assert.deepEqual(
          search.items.map((x) => x.id),
          [ids[0]],
        );
      },
    );
    await t.test("closed/missing concealed and no query widening", async () => {
      assert.equal((await get(route + "/" + ids[2])).status, 404);
      assert.equal((await get(route + "/" + randomUUID())).status, 404);
      for (const q of [
        "limit=0",
        "limit=101",
        "limit=1&limit=2",
        "after=BAD",
        "publisherId=" + publisher,
        "minBudgetMinor=1",
        "q=",
      ])
        assert.equal((await get(route + "?" + q)).status, 400);
    });
    await t.test(
      "public surface cannot mutate or authenticate private endpoints",
      async () => {
        assert.equal(
          (
            await fetch(base + route, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: "{}",
            })
          ).status,
          404,
        );
        assert.equal((await get("/internal/v1/marketplace/jobs")).status, 503);
        assert.equal(
          (
            await pool.query(
              "SELECT enabled FROM marketplace_event_control WHERE id=true",
            )
          ).rows[0].enabled,
          false,
        );
        assert.equal(
          (
            await pool.query(
              "SELECT count(*)::int n FROM marketplace_application",
            )
          ).rows[0].n,
          0,
        );
      },
    );
    await t.test(
      "disabled/prod profile does not implicitly expose jobs",
      async () => {
        disabled = await createMarketplaceApp(
          runtimeConfig({
            ...env,
            MARKETPLACE_ANONYMOUS_JOBS_ENABLED: "false",
          }),
        );
        await disabled.listen(0, "127.0.0.1");
        assert.equal(
          (await fetch((await disabled.getUrl()) + route)).status,
          404,
        );
        assert.throws(() => runtimeConfig({ ...env, NODE_ENV: "production" }));
      },
    );
  } finally {
    if (app) await app.close();
    if (disabled) await disabled.close();
    await pool.end();
    await admin.query("DROP SCHEMA " + schema + " CASCADE");
    await admin.end();
  }
});
