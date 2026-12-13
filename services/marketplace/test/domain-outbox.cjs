const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID, generateKeyPairSync, sign } = require("node:crypto");
const { Pool } = require("pg");
const { applyMigrations } = require("../dist/migrations");
const {
  JobPublication,
  ApplicationSubmission,
} = require("../dist/marketplace");
const { JobDrafts } = require("../dist/job-drafts");
const {
  validateDomainEvent,
  KafkaDomainPublisher,
  PostgresDomainOutbox,
} = require("../dist/domain-outbox");
const { runtimeConfig } = require("../dist/runtime-config");
const { createMarketplaceApp } = require("../dist/runtime");
const registration = {
  profile: "OWNED_DISPOSABLE_TEST",
  schemaRevision: "candidate-owned-verification-v1",
};
test("Marketplace outbox persists atomic stable events, retains uncertain ACKs and fences stale workers", async (t) => {
  const url = new URL(process.env.MARKETPLACE_TEST_DATABASE_URL);
  assert.equal(url.pathname, "/gigzlk_marketplace_test");
  const admin = new Pool({ connectionString: url.href }),
    schema = "outbox_" + randomUUID().replaceAll("-", "");
  await admin.query("CREATE SCHEMA " + schema);
  url.searchParams.set("options", "-c search_path=" + schema);
  const pool = new Pool({ connectionString: url.href });
  const jobs = new JobPublication(pool),
    applications = new ApplicationSubmission(pool),
    publisher = { accountId: randomUUID(), audience: "MARKETPLACE" },
    worker = { accountId: randomUUID(), audience: "MARKETPLACE" };
  const command = {
    requestId: randomUUID(),
    title: "Owned fixture",
    description: "No personal data",
    budgetMinor: 100,
  };
  let job;
  try {
    await applyMigrations({ connectionString: url.href });
    await t.test(
      "disabled/capacity-denied capture rolls domain write back",
      async () => {
        await assert.rejects(
          () => jobs.publish(publisher, command),
          (e) => e.getStatus() === 503,
        );
        assert.equal(
          (await pool.query("SELECT count(*)::int n FROM marketplace_job"))
            .rows[0].n,
          0,
        );
        await pool.query(
          "UPDATE marketplace_event_control SET enabled=true,retained_record_limit=100 WHERE id=true",
        );
      },
    );
    await t.test(
      "concurrent exact commands and draft publication each capture one stable event",
      async () => {
        const published = await Promise.all([
          jobs.publish(publisher, command),
          jobs.publish(publisher, command),
        ]);
        assert.deepEqual(published[0], published[1]);
        job = published[0];
        const submitted = await Promise.all([
          applications.submit(worker, { jobId: job.id, message: "Owned" }),
          applications.submit(worker, { jobId: job.id, message: "Owned" }),
        ]);
        assert.deepEqual(submitted[0], submitted[1]);
        const drafts = new JobDrafts(pool),
          draft = await drafts.create(publisher, {
            ...command,
            requestId: randomUUID(),
          });
        await drafts.publish(publisher, draft.id, 1);
        const rows = (
          await pool.query(
            "SELECT * FROM marketplace_event_outbox ORDER BY created_at,event_id",
          )
        ).rows;
        assert.equal(rows.length, 3);
        assert.equal(
          rows.filter((r) => r.event_type === "job.published").length,
          2,
        );
        assert.equal(
          rows.find((r) => r.event_type === "application.submitted").data
            .workerAccountId,
          worker.accountId,
        );
        const count = (
          await pool.query(
            "SELECT count(*)::int n FROM marketplace_event_outbox",
          )
        ).rows[0].n;
        await pool.query(
          "UPDATE marketplace_event_control SET retained_record_limit=$1 WHERE id=true",
          [count],
        );
        await assert.rejects(
          () =>
            jobs.publish(publisher, { ...command, requestId: randomUUID() }),
          (e) => e.getStatus() === 503,
        );
        assert.equal(
          (
            await pool.query(
              "SELECT count(*)::int n FROM marketplace_event_outbox",
            )
          ).rows[0].n,
          count,
        );
        await pool.query(
          "UPDATE marketplace_event_control SET retained_record_limit=100 WHERE id=true",
        );
      },
    );
    await t.test(
      "schema validation and unregistered publisher deny before broker IO",
      async () => {
        const row = (
          await pool.query(
            "SELECT * FROM marketplace_event_outbox ORDER BY created_at,event_id LIMIT 1",
          )
        ).rows[0];
        const event = {
          eventId: row.event_id,
          eventType: row.event_type,
          schemaVersion: 1,
          producer: "marketplace",
          aggregateId: row.aggregate_id,
          aggregateVersion: row.aggregate_version,
          correlationId: row.correlation_id,
          occurredAt: row.occurred_at.toISOString(),
          data: row.data,
        };
        assert.ok(Object.isFrozen(validateDomainEvent(event)));
        assert.throws(() =>
          validateDomainEvent({ ...event, accessToken: "secret" }),
        );
        assert.throws(() =>
          validateDomainEvent({
            ...event,
            data: { ...event.data, workerId: "wrong" },
          }),
        );
        let sent = 0;
        const transport = {
          async send(request) {
            sent++;
            return [{ topicName: request.topic, partition: 0, errorCode: 0 }];
          },
        };
        const topics = {
          "job.published": "owned.jobs",
          "application.submitted": "owned.apps",
        };
        await assert.rejects(() =>
          new KafkaDomainPublisher(transport, topics, () => {}).publish(event),
        );
        assert.equal(sent, 0);
        const registered = new KafkaDomainPublisher(
          transport,
          topics,
          () => {},
          registration,
        );
        await registered.publish(event);
        assert.equal(sent, 1);
      },
    );
    await t.test("disabled controls never dispatch retained pending events",async()=>{
      const before=(await pool.query('SELECT sum(attempts)::int n FROM marketplace_event_outbox')).rows[0].n;
      await pool.query('UPDATE marketplace_event_control SET enabled=false WHERE id=true');
      let calls=0;try{
        const box=new PostgresDomainOutbox(pool,{async publish(){calls++;}},()=>{},{leaseMs:6000,retryMs:1});
        assert.equal(await box.runOnce(),'EMPTY');assert.equal(calls,0);
        assert.equal((await pool.query('SELECT sum(attempts)::int n FROM marketplace_event_outbox')).rows[0].n,before);
      }finally{await pool.query('UPDATE marketplace_event_control SET enabled=true WHERE id=true');}
    });
    await t.test(
      "lost broker ACK retries identical event; database claim never becomes business retry",
      async () => {
        const deliveries = [];
        let lost = true;
        const outbox = new PostgresDomainOutbox(
          pool,
          {
            async publish(event) {
              deliveries.push(event);
              if (lost) {
                lost = false;
                throw Error("Broker ACK lost");
              }
            },
          },
          () => {},
          { leaseMs: 6000, retryMs: 1 },
        );
        assert.equal(await outbox.runOnce(), "PENDING");
        await pool.query(
          "UPDATE marketplace_event_outbox SET next_attempt_at=clock_timestamp() WHERE sent_at IS NULL",
        );
        assert.equal(await outbox.runOnce(), "SENT");
        assert.deepEqual(deliveries[0], deliveries[1]);
        assert.equal(
          (
            await pool.query(
              "SELECT attempts FROM marketplace_event_outbox WHERE event_id=$1",
              [deliveries[0].eventId],
            )
          ).rows[0].attempts,
          2,
        );
      },
    );
    await t.test(
      "stale worker cannot mark a replaced claim delivered; event history stays immutable",
      async () => {
        let release, reached;
        const held = new Promise((r) => {
            release = r;
          }),
          entered = new Promise((r) => {
            reached = r;
          });
        let id;
        const box = new PostgresDomainOutbox(
          pool,
          {
            async publish(event) {
              id = event.eventId;
              reached();
              await held;
            },
          },
          () => {},
          { leaseMs: 6000, retryMs: 1 },
        );
        const pending = box.runOnce();
        try {
          await entered;
          await pool.query(
            "UPDATE marketplace_event_outbox SET claim_id=$2,lease_until=clock_timestamp()+interval '30 seconds' WHERE event_id=$1",
            [id, randomUUID()],
          );
        } finally {
          release();
        }
        assert.equal(await pending, "PENDING");
        assert.equal(
          (
            await pool.query(
              "SELECT sent_at FROM marketplace_event_outbox WHERE event_id=$1",
              [id],
            )
          ).rows[0].sent_at,
          null,
        );
        await assert.rejects(
          () =>
            pool.query(
              "UPDATE marketplace_event_outbox SET data='{}' WHERE event_id=$1",
              [id],
            ),
          (e) => e.code === "23514",
        );
      },
    );
    await t.test(
      "explicit runtime needs independent authority, pins real JWT principal, and denies revoked profile",
      async () => {
        const config = runtimeConfig({
          MARKETPLACE_DATABASE_URL: url.href,
          PORT: "3012",
          CORE_SPINE_RUNTIME_PROFILE: "REVIEWED_NON_PRODUCTION",
        });
        await assert.rejects(() => createMarketplaceApp(config));
        assert.throws(() =>
          runtimeConfig({
            MARKETPLACE_DATABASE_URL: url.href,
            PORT: "3012",
            NODE_ENV: "production",
            CORE_SPINE_RUNTIME_PROFILE: "REVIEWED_NON_PRODUCTION",
          }),
        );
        const keys = generateKeyPairSync("rsa", { modulusLength: 2048 }),
          issuer = "urn:test:core-auth";
        let permitted = true;
        let app;
        const now = Math.floor(Date.now() / 1000),
          b = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
        const unsigned =
          b({ alg: "RS256", typ: "at+jwt", kid: "fixture" }) +
          "." +
          b({
            iss: issuer,
            aud: "marketplace",
            sub: publisher.accountId,
            sid: randomUUID(),
            jti: randomUUID().replaceAll("-", ""),
            iat: now,
            exp: now + 60,
            auth_time: now - 1,
            amr: ["pwd"],
          });
        const token =
          unsigned +
          "." +
          sign("sha256", Buffer.from(unsigned), keys.privateKey).toString(
            "base64url",
          );
        try {
          app = await createMarketplaceApp(config, {
            assertCurrent() {
              if (!permitted) throw Error("Revoked");
            },
            create() {
              return {
                issuer,
                keys: {
                  async get() {
                    return keys.publicKey;
                  },
                },
                async requireSession(principal) {
                  assert.equal(principal.accountId, publisher.accountId);
                  assert.ok(Object.isFrozen(principal));
                },
                writeAuthority: {
                  async requireWrite(principal) {
                    assert.equal(principal.accountId, publisher.accountId);
                    assert.ok(Object.isFrozen(principal));
                  },
                },
              };
            },
          });
          await app.listen(0, "127.0.0.1");
          const base = await app.getUrl();
          assert.equal(
            (
              await fetch(base + "/internal/v1/marketplace/jobs", {
                headers: { Authorization: "Bearer " + token },
              })
            ).status,
            200,
          );
          permitted = false;
          assert.equal((await fetch(base + "/health/ready")).status, 503);
          assert.equal(
            (
              await fetch(base + "/internal/v1/marketplace/jobs", {
                headers: { Authorization: "Bearer " + token },
              })
            ).status,
            503,
          );
        } finally {
          if (app) await app.close();
        }
      },
    );
  } finally {
    await pool.end();
    await admin.end();
  }
});
