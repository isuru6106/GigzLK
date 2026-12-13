require("reflect-metadata");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { NestFactory } = require("@nestjs/core");
const { Pool } = require("pg");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { LearningModule } = require("../dist/learning.module");
const { LearningCatalog } = require("../dist/catalog");
const { HttpAuthority, DomainErrors } = require("../dist/http-boundary");
const {
  catalogCommand,
  progressCommand,
  assessmentDefinition,
} = require("../dist/http.controller");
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
test("mounted default Learning transport denies header/body authority before storage", async () => {
  let calls = 0;
  const s = await server(
    LearningModule.withPool({
      connect() {
        calls++;
        throw Error("must not connect");
      },
    }),
  );
  try {
    const r = await post(s.url + "/api/v1/learning/courses/commands", {
      actorId: randomUUID(),
      role: "ADMIN",
    });
    assert.equal(r.status, 503);
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.equal(calls, 0);
  } finally {
    await s.app.close();
  }
});
test("Learning schemas reject actor claims, unsafe video, unknown fields and malformed assessments", () => {
  const id = randomUUID();
  assert.equal(
    catalogCommand.safeParse({
      action: "CREATE",
      courseId: id,
      title: "Synthetic",
      actorId: id,
    }).success,
    false,
  );
  assert.equal(
    catalogCommand.safeParse({
      action: "EDIT",
      courseId: id,
      expectedRevision: 1,
      title: "Synthetic",
      lessons: [
        { id, title: "Video", body: "text", videoUrl: "javascript:alert(1)" },
      ],
    }).success,
    false,
  );
  assert.equal(
    progressCommand.safeParse({
      action: "ENROL",
      courseId: id,
      publishedRevision: "1",
    }).success,
    false,
  );
  assert.equal(
    assessmentDefinition.safeParse({ questions: [] }).success,
    false,
  );
});
test("real PostgreSQL course transport retains concurrent retry identity and strict input validation", async () => {
  const url = new URL(process.env.LEARNING_TEST_DATABASE_URL);
  assert.ok(["127.0.0.1", "localhost"].includes(url.hostname));
  assert.equal(url.pathname, "/gigzlk_learning_test");
  const schema = "http_learning_" + randomUUID().replaceAll("-", "");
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
      "001_catalog.sql",
      "002_progress.sql",
      "003_assessments.sql",
      "004_badges_media.sql",
    ])
      await pool.query(
        readFileSync(join(__dirname, "../migrations", f), "utf8"),
      );
    const proof = Symbol("synthetic-http-author");
    const domain = {
      async callerScope(p) {
        assert.equal(p, proof);
        return "synthetic-http-author";
      },
      async require(p) {
        assert.equal(p, proof);
      },
    };
    // Actual reviewed module/guard composition; all authority below is synthetic.
    const { createReviewedLearningComposition } = require('../dist/reviewed-composition');
    const { LearnerAuthority } = require('../dist/progress');
    const { ObjectStorage } = require('../dist/media');
    const composition = createReviewedLearningComposition(
      { NODE_ENV:'test', LEARNING_RUNTIME_PROFILE:'REVIEWED_NON_PRODUCTION' },
      { assertCurrent(){}, http:{async authenticate(){return proof;}},
        catalog:domain, learner:new LearnerAuthority(), storage:new ObjectStorage() },
    );
    const metadata = LearningModule.withPool(pool,composition);
    s = await server(metadata);
    const key = randomUUID(),
      id = randomUUID(),
      body = { action: "CREATE", courseId: id, title: "Synthetic HTTP" };
    const replies = await Promise.all([
      post(s.url + "/api/v1/learning/courses/commands", body, key),
      post(s.url + "/api/v1/learning/courses/commands", body, key),
    ]);
    assert.ok(replies.every((r) => r.status === 201));
    assert.deepEqual(await replies[0].json(), await replies[1].json());
    assert.equal(
      (await pool.query("SELECT count(*)::int n FROM learning_course")).rows[0]
        .n,
      1,
    );
    assert.equal(
      (
        await post(s.url + "/api/v1/learning/courses/commands", {
          ...body,
          actorId: id,
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await post(
          s.url + "/api/v1/learning/courses/commands",
          { ...body, title: "changed" },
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
