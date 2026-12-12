const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const { randomUUID } = require("node:crypto");
const { Kafka, logLevel } = require("kafkajs");
const { Pool } = require("pg");
const { applyMigrations } = require("../dist/migrations");
const {
  JobPublication,
  ApplicationSubmission,
} = require("../dist/marketplace");
const {
  KafkaDomainPublisher,
  PostgresDomainOutbox,
} = require("../dist/domain-outbox");
const {
  KafkaDomainPublisher: ContractPublisher,
} = require("../../contract/dist/domain-outbox");
test("owned real Kafka receives schema-valid stable event identities through ambiguous ACK retry", async () => {
  const fixture = JSON.parse(
    readFileSync(process.env.CORE_SPINE_FIXTURE_FILE, "utf8"),
  );
  assert.equal(fixture.kind, "MEMBER2_OWNED_CORE_SPINE");
  assert.match(fixture.nonce, /^[a-f0-9]{16}$/);
  assert.match(fixture.broker, /^127\.0\.0\.1:[0-9]+$/);
  const url = new URL(process.env.MARKETPLACE_TEST_DATABASE_URL);
  assert.equal(url.pathname, "/gigzlk_marketplace_test");
  const root = new Pool({ connectionString: url.href }),
    schema = "kafka_" + randomUUID().replaceAll("-", "");
  await root.query("CREATE SCHEMA " + schema);
  url.searchParams.set("options", "-c search_path=" + schema);
  const pool = new Pool({ connectionString: url.href });
  const kafka = new Kafka({
    clientId: "owned-" + fixture.nonce,
    brokers: [fixture.broker],
    logLevel: logLevel.NOTHING,
    retry: { retries: 5, initialRetryTime: 200, maxRetryTime: 1000 },
    connectionTimeout: 3000,
    requestTimeout: 5000,
  });
  const admin = kafka.admin(),
    producer = kafka.producer({
      idempotent: true,
      maxInFlightRequests: 1,
      retry: { retries: 1, initialRetryTime: 100, maxRetryTime: 100 },
    }),
    consumer = kafka.consumer({
      groupId: "owned-" + fixture.nonce,
      retry: { retries: 5, initialRetryTime: 200, maxRetryTime: 1000 },
    });
  const topics = [
    "m2." + fixture.nonce + ".marketplace",
    "m2." + fixture.nonce + ".contract",
  ];
  let timeout;
  try {
    await admin.connect();
    await admin.createTopics({
      waitForLeaders: true,
      topics: topics.map((topic) => ({
        topic,
        numPartitions: 1,
        replicationFactor: 1,
      })),
    });
    await producer.connect();
    await consumer.connect();
    await consumer.subscribe({ topics, fromBeginning: true });
    const seen = [];
    let complete, joined, crash;
    const received = new Promise((resolve) => {
        complete = resolve;
      }),
      groupJoined = new Promise((resolve) => {
        joined = resolve;
      });
    consumer.on(consumer.events.GROUP_JOIN, () => joined());
    consumer.on(consumer.events.CRASH, (event) => {
      crash = event.payload.error?.name;
    });
    await consumer.run({
      eachMessage: async ({ message }) => {
        const body = JSON.parse(message.value.toString());
        assert.equal(message.headers.eventId.toString(), body.eventId);
        seen.push(body);
        if (new Set(seen.map((e) => e.eventId)).size >= 4) complete();
      },
    });
    await Promise.race([
      groupJoined,
      new Promise((_, reject) => {
        timeout = setTimeout(
          () =>
            reject(
              Error("Owned consumer group admission deadline; crash=" + crash),
            ),
          30000,
        );
      }),
    ]);
    clearTimeout(timeout);
    await applyMigrations({ connectionString: url.href });
    await pool.query(
      "UPDATE marketplace_event_control SET enabled=true,retained_record_limit=20 WHERE id=true",
    );
    const publisher = { accountId: randomUUID(), audience: "MARKETPLACE" },
      worker = { accountId: randomUUID(), audience: "MARKETPLACE" };
    const job = await new JobPublication(pool).publish(publisher, {
      requestId: randomUUID(),
      title: "Owned Kafka fixture",
      description: "Synthetic data",
      budgetMinor: 100,
    });
    await new ApplicationSubmission(pool).submit(worker, {
      jobId: job.id,
      message: "Synthetic application",
    });
    let lost = true;
    const ambiguous = {
      async send(request) {
        const ack = await producer.send(request);
        if (lost) {
          lost = false;
          throw Error("Lost ACK AFTER broker confirmation");
        }
        return ack;
      },
    };
    const registration = {
      profile: "OWNED_DISPOSABLE_TEST",
      schemaRevision: "candidate-owned-v1",
    };
    const transport = new KafkaDomainPublisher(
      ambiguous,
      { "job.published": topics[0], "application.submitted": topics[0] },
      () => {},
      registration,
    );
    const box = new PostgresDomainOutbox(pool, transport, () => {}, {
      leaseMs: 20000,
      retryMs: 1,
    });
    assert.equal(await box.runOnce(), "PENDING");
    await pool.query(
      "UPDATE marketplace_event_outbox SET next_attempt_at=clock_timestamp() WHERE sent_at IS NULL",
    );
    assert.equal(await box.runOnce(), "SENT");
    assert.equal(await box.runOnce(), "SENT");
    const assignmentId = randomUUID(),
      contractId = randomUUID(),
      common = {
        assignmentId,
        contractId,
        publisherAccountId: publisher.accountId,
        workerAccountId: worker.accountId,
        acceptedContractRevision: 1,
      };
    const candidateContract = new ContractPublisher(
      producer,
      { "contract.activated": topics[1], "contract.completed": topics[1] },
      () => {},
      registration,
    );
    for (const [eventType, revision] of [
      ["contract.activated", 2],
      ["contract.completed", 3],
    ]) {
      const data = {
        ...common,
        revision,
        ...(revision === 3
          ? {
              submissionId: randomUUID(),
              submissionRevision: 1,
              approvalReference: randomUUID(),
              approvedAt: new Date().toISOString(),
            }
          : {}),
      };
      await candidateContract.publish({
        eventId: randomUUID(),
        eventType,
        schemaVersion: 1,
        producer: "contract",
        aggregateId: assignmentId,
        aggregateVersion: revision,
        correlationId: randomUUID(),
        occurredAt: new Date().toISOString(),
        data,
      });
    } // Synthetic approved transition envelopes in OWNED topics only; never live Contract grants.
    await Promise.race([
      received,
      new Promise((_, reject) => {
        timeout = setTimeout(
          () =>
            reject(
              Error(
                "Owned Kafka receipt deadline; received=" +
                  seen.length +
                  "; crash=" +
                  crash +
                  "; types=" +
                  [...new Set(seen.map((e) => e.eventType))].join(","),
              ),
            ),
          30000,
        );
      }),
    ]);
    const unique = new Map();
    for (const event of seen) {
      if (unique.has(event.eventId))
        assert.deepEqual(unique.get(event.eventId), event);
      unique.set(event.eventId, event);
    }
    assert.equal(unique.size, 4);
    assert.deepEqual([...new Set(seen.map((e) => e.eventType))].sort(), [
      "application.submitted",
      "contract.activated",
      "contract.completed",
      "job.published",
    ]);
    assert.equal(
      (
        await pool.query(
          "SELECT max(attempts)::int n FROM marketplace_event_outbox",
        )
      ).rows[0].n,
      2,
    );
    assert.equal(
      (
        await pool.query(
          "SELECT count(*)::int n FROM marketplace_event_outbox WHERE sent_at IS NOT NULL",
        )
      ).rows[0].n,
      2,
    );
  } finally {
    if (timeout) clearTimeout(timeout);
    await consumer.disconnect().catch(() => {});
    await producer.disconnect().catch(() => {});
    await admin.disconnect().catch(() => {});
    await pool.end();
    await root.end();
  }
});
