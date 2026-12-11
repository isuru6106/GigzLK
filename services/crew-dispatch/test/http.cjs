require("reflect-metadata");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { NestFactory } = require("@nestjs/core");
const { Pool } = require("pg");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { CrewModule } = require("../dist/crew.module");
const { CrewGroups } = require("../dist/groups");
const { HttpAuthority, DomainErrors } = require("../dist/http-boundary");
const { groupCommand, staffingCommand } = require("../dist/http.controller");
async function server(metadata) {
  const app = await NestFactory.create(metadata, { logger: false });
  app.useGlobalFilters(new DomainErrors());
  await app.listen(0, "127.0.0.1");
  return { app, url: await app.getUrl() };
}
async function post(url, body, key = randomUUID()) {
  return fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": key,
      Authorization: "Bearer synthetic-untrusted",
    },
    body: JSON.stringify(body),
  });
}
test("mounted default Crew transport denies supplied identity before storage", async () => {
  let calls = 0;
  const s = await server(
    CrewModule.withPool({
      connect() {
        calls++;
        throw Error("must not connect");
      },
    }),
  );
  try {
    const r = await post(s.url + "/api/v1/crew/groups/commands", {
      role: "ADMIN",
      accountId: randomUUID(),
    });
    assert.equal(r.status, 503);
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.equal(calls, 0);
  } finally {
    await s.app.close();
  }
});
test("Crew schemas reject claimed identity, assignment confirmations and unbounded roles", () => {
  const id = randomUUID();
  assert.equal(
    groupCommand.safeParse({
      action: "CREATE_CREW",
      crewId: id,
      name: "Synthetic",
      accountId: id,
    }).success,
    false,
  );
  assert.equal(
    staffingCommand.safeParse({
      action: "ACCEPT",
      requestId: id,
      invitationId: id,
      assignmentConfirmed: true,
    }).success,
    false,
  );
  assert.equal(
    staffingCommand.safeParse({
      action: "CREATE",
      requestId: id,
      shiftId: id,
      shiftRevision: "fixture",
      roles: [{ id, name: "Synthetic", quantity: 51 }],
    }).success,
    false,
  );
});
test("real PostgreSQL crew transport preserves concurrent original operation and rejects rebinding", async () => {
  const url = new URL(process.env.CREW_TEST_DATABASE_URL);
  assert.ok(["127.0.0.1", "localhost"].includes(url.hostname));
  assert.equal(url.pathname, "/gigzlk_crew_test");
  const schema = "http_crew_" + randomUUID().replaceAll("-", "");
  const owner = new Pool({ connectionString: url.href });
  await owner.query("CREATE SCHEMA " + schema);
  await owner.end();
  const pool = new Pool({
    connectionString: url.href,
    options: "-c search_path=" + schema,
  });
  let s;
  try {
    for (const f of [
      "001_staffing.sql",
      "002_crews.sql",
      "003_assignment_coordination.sql",
    ])
      await pool.query(
        readFileSync(join(__dirname, "../migrations", f), "utf8"),
      );
    const proof = Symbol("synthetic-http-author"),
      actor = randomUUID();
    const domain = {
      async resolve(p) {
        assert.equal(p, proof);
        return { callerScope: "synthetic-http-owner", accountId: actor };
      },
      async require(p) {
        assert.equal(p, proof);
      },
    };
    const metadata = CrewModule.withPool(pool);
    metadata.providers = metadata.providers.map((p) =>
      p === HttpAuthority
        ? {
            provide: HttpAuthority,
            useValue: {
              async authenticate() {
                return proof;
              },
            },
          }
        : p.provide === CrewGroups
          ? { provide: CrewGroups, useValue: new CrewGroups(pool, domain) }
          : p,
    );
    s = await server(metadata);
    const key = randomUUID(),
      id = randomUUID(),
      body = { action: "CREATE_CREW", crewId: id, name: "Synthetic HTTP" };
    const replies = await Promise.all([
      post(s.url + "/api/v1/crew/groups/commands", body, key),
      post(s.url + "/api/v1/crew/groups/commands", body, key),
    ]);
    assert.ok(replies.every((r) => r.status === 201));
    assert.deepEqual(await replies[0].json(), await replies[1].json());
    assert.equal(
      (await pool.query("SELECT count(*)::int n FROM crew_group")).rows[0].n,
      1,
    );
    assert.equal(
      (
        await post(s.url + "/api/v1/crew/groups/commands", {
          ...body,
          accountId: actor,
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await post(
          s.url + "/api/v1/crew/groups/commands",
          { ...body, name: "changed" },
          key,
        )
      ).status,
      409,
    );
  } finally {
    if (s) await s.app.close();
    await pool.end();
  }
});
