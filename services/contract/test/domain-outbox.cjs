const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID, generateKeyPairSync, sign } = require("node:crypto");
const { Pool } = require("pg");
const { applyMigrations } = require("../dist/migrations");
const {
  writeContractEvent,
  validateDomainEvent,
} = require("../dist/contract-events");
const {
  KafkaDomainPublisher,
  PostgresDomainOutbox,
} = require("../dist/domain-outbox");
const {
  OperationsAssignmentAuthority,
} = require("../dist/operations-assignment-authority");
const { runtimeConfig } = require("../dist/runtime-config");
const { createContractApp } = require("../dist/runtime");
test("Contract events remain candidates and acceptance never becomes operational activation", async (t) => {
  const url = new URL(process.env.CONTRACT_TEST_DATABASE_URL);
  assert.equal(url.pathname, "/gigzlk_contract_transport_test");
  const admin = new Pool({ connectionString: url.href }),
    schema = "contract_events_" + randomUUID().replaceAll("-", "");
  await admin.query("CREATE SCHEMA " + schema);
  url.searchParams.set("options", "-c search_path=" + schema);
  const pool = new Pool({ connectionString: url.href });
  let app;
  const contractId = randomUUID(),
    assignmentId = randomUUID(),
    publisher = randomUUID(),
    worker = randomUUID();
  const common = {
    assignmentId,
    contractId,
    publisherAccountId: publisher,
    workerAccountId: worker,
    acceptedContractRevision: 1,
    revision: 2,
  };
  const activation = {
    eventId: randomUUID(),
    eventType: "contract.activated",
    schemaVersion: 1,
    producer: "contract",
    aggregateId: assignmentId,
    aggregateVersion: 2,
    correlationId: randomUUID(),
    occurredAt: new Date().toISOString(),
    data: common,
  };
  try {
    await applyMigrations({ connectionString: url.href });
    await pool.query(
      "INSERT INTO accepted_contract(id,assignment_id,source_offer_id,publisher_id,worker_id,payload) VALUES($1,$2,$3,$4,$5,$6)",
      [
        contractId,
        assignmentId,
        randomUUID(),
        publisher,
        worker,
        { terms: "Owned accepted snapshot" },
      ],
    );
    await t.test(
      "accepted Contract produces no activation event; absent policy cannot enqueue",
      async () => {
        assert.equal(
          (
            await pool.query(
              "SELECT count(*)::int n FROM contract_event_outbox",
            )
          ).rows[0].n,
          0,
        );
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          await assert.rejects(() => writeContractEvent(client, activation));
          await client.query("ROLLBACK");
        } finally {
          client.release();
        }
        assert.equal(
          (
            await pool.query(
              "SELECT count(*)::int n FROM contract_event_outbox",
            )
          ).rows[0].n,
          0,
        );
      },
    );
    await t.test(
      "candidate schemas enforce exact binding and exact completion approval",
      async () => {
        assert.ok(Object.isFrozen(validateDomainEvent(activation)));
        assert.throws(() =>
          validateDomainEvent({
            ...activation,
            eventType: "contract.accepted",
          }),
        );
        assert.throws(() =>
          validateDomainEvent({
            ...activation,
            eventType: "contract.completed",
          }),
        );
        const completed = {
          ...activation,
          eventId: randomUUID(),
          eventType: "contract.completed",
          aggregateVersion: 3,
          data: {
            ...common,
            revision: 3,
            submissionId: randomUUID(),
            submissionRevision: 1,
            approvalReference: randomUUID(),
            approvedAt: new Date().toISOString(),
          },
        };
        assert.equal(
          validateDomainEvent(completed).eventType,
          "contract.completed",
        );
        assert.throws(() =>
          validateDomainEvent({
            ...completed,
            data: { ...completed.data, accessToken: "forbidden" },
          }),
        );
      },
    );
    await t.test("authority revoked during a real control-row lock wait rolls back without an event", async () => {
      await pool.query("UPDATE contract_event_control SET enabled=true,retained_record_limit=100 WHERE id=true");
      const blocker = await pool.connect(), writer = await pool.connect();
      let current = true, checks = 0, pending;
      try {
        await blocker.query("BEGIN");
        await blocker.query("SELECT id FROM contract_event_control WHERE id=true FOR UPDATE");
        await writer.query("BEGIN");
        await writer.query("SET LOCAL statement_timeout='10s'");
        const pid = (await writer.query("SELECT pg_backend_pid() pid")).rows[0].pid;
        pending = (async () => {
          try {
            await writeContractEvent(writer, activation, { assertConfirmedTransition(event) {
              assert.equal(event.eventId, activation.eventId);
              checks++;
              if (!current) throw Error("Transition authority revoked");
            } });
            await writer.query("COMMIT");
          } catch (error) {
            await writer.query("ROLLBACK");
            throw error;
          }
        })();
        const rejected = assert.rejects(pending, /Transition authority revoked/);
        const deadline = Date.now() + 5000;
        for (;;) {
          const waiting = (await pool.query("SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1", [pid])).rows[0];
          if (waiting?.wait_event_type === "Lock") break;
          assert.ok(Date.now() < deadline, "writer must actually wait on the database lock");
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert.equal(checks, 1);
        current = false;
        await blocker.query("ROLLBACK");
        await rejected;
        assert.equal(checks, 2);
        assert.equal((await pool.query("SELECT count(*)::int n FROM contract_event_outbox")).rows[0].n, 0);
        assert.equal((await writer.query("SELECT 1 AS usable")).rows[0].usable, 1);
      } finally {
        await blocker.query("ROLLBACK");
        if (pending) await pending.catch(() => {});
        await writer.query("ROLLBACK");
        blocker.release(); writer.release();
      }
    });
    await t.test(
      "owned synthetic transition proof appends atomically and unchanged retries retain one event",
      async () => {
        await pool.query(
          "UPDATE contract_event_control SET enabled=true,retained_record_limit=100 WHERE id=true",
        );
        const client = await pool.connect();
        const proof = {
          assertConfirmedTransition(event) {
            assert.equal(event.aggregateId, assignmentId);
          },
        }; // Fixture only; no live lifecycle grant.
        try {
          await client.query("BEGIN");
          await writeContractEvent(client, activation, proof);
          await client.query("ROLLBACK");
          assert.equal(
            (
              await pool.query(
                "SELECT count(*)::int n FROM contract_event_outbox",
              )
            ).rows[0].n,
            0,
          );
          await client.query("BEGIN");
          await writeContractEvent(client, activation, proof);
          await writeContractEvent(client, activation, proof);
          await client.query("COMMIT");
          assert.equal(
            (
              await pool.query(
                "SELECT count(*)::int n FROM contract_event_outbox",
              )
            ).rows[0].n,
            1,
          );
        } finally {
          client.release();
        }
        let sent = 0;
        const producer = {
          async send() {
            sent++;
          },
        };
        const kafka = new KafkaDomainPublisher(
          producer,
          {
            "contract.activated": "owned.activation",
            "contract.completed": "owned.completion",
          },
          () => {},
        );
        await assert.rejects(() => kafka.publish(activation));
        assert.equal(sent, 0);
        const box = new PostgresDomainOutbox(pool, kafka, () => {}, {
          leaseMs: 6000,
          retryMs: 1,
        });
        assert.equal(await box.runOnce(), "PENDING");
        assert.equal(sent, 0);
      },
    );
    await t.test(
      "explicit Contract runtime preserves real lookup-only assertion audience/replay boundaries",
      async () => {
        const cfg = runtimeConfig({
          CONTRACT_DATABASE_URL: url.href,
          CORE_SPINE_RUNTIME_PROFILE: "REVIEWED_NON_PRODUCTION",
        });
        await assert.rejects(() => createContractApp(cfg));
        assert.throws(() =>
          runtimeConfig({
            CONTRACT_DATABASE_URL: url.href,
            CORE_SPINE_RUNTIME_PROFILE: "REVIEWED_NON_PRODUCTION",
            NODE_ENV: "production",
          }),
        );
        const keys = generateKeyPairSync("rsa", { modulusLength: 2048 }),
          identity = "urn:test:operations",
          audience = "urn:test:contract";
        let current = true;
        app = await createContractApp(cfg, {
          assertCurrent() {
            if (!current) throw Error("Revoked");
          },
          create(p) {
            return new OperationsAssignmentAuthority(
              p,
              {
                issuer: identity,
                subject: identity,
                audience,
                keys: new Map([["fixture", keys.publicKey]]),
              },
              async (id) => id === assignmentId,
            );
          },
        });
        await app.listen(0, "127.0.0.1");
        const endpoint =
          (await app.getUrl()) +
          "/internal/v1/contracts/assignments/" +
          assignmentId;
        const b = (v) => Buffer.from(JSON.stringify(v)).toString("base64url"),
          now = Math.floor(Date.now() / 1000),
          unsigned =
            b({
              alg: "RS256",
              typ: "gigzlk-service-assertion+jwt",
              kid: "fixture",
            }) +
            "." +
            b({
              iss: identity,
              sub: identity,
              aud: audience,
              iat: now,
              exp: now + 30,
              jti: randomUUID().replaceAll("-", ""),
            });
        const token =
          unsigned +
          "." +
          sign("sha256", Buffer.from(unsigned), keys.privateKey).toString(
            "base64url",
          );
        assert.equal(
          (
            await fetch(endpoint, {
              headers: { Authorization: "Bearer " + token },
            })
          ).status,
          200,
        );
        assert.equal(
          (
            await fetch(endpoint, {
              headers: { Authorization: "Bearer " + token },
            })
          ).status,
          401,
        );
        current = false;
        assert.equal((await fetch(endpoint)).status, 503);
      },
    );
  } finally {
    if (app) await app.close();
    await pool.end();
    await admin.end();
  }
});
