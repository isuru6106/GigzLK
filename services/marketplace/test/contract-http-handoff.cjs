// Real HTTP/RSA/replay/PostgreSQL; owner/grant decisions are explicitly synthetic.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID, generateKeyPairSync } = require("node:crypto");
const { Pool } = require("pg");
const { applyMigrations: marketMigrations } = require("../dist/migrations");
const {
  JobPublication,
  ApplicationSubmission,
} = require("../dist/marketplace");
const { Offers } = require("../dist/offers");
const {
  prepareAcceptedOfferHandoff,
} = require("../dist/accepted-offer-http-client");
const { createContractApp } = require("../../contract/dist/runtime");
const { runtimeConfig } = require("../../contract/dist/runtime-config");
const { applyMigrations } = require("../../contract/dist/migrations");
const {
  createReviewedContractComposition,
} = require("../../contract/dist/reviewed-runtime-composition");
const {
  MarketplaceServiceAssertionSigner,
} = require("../dist/marketplace-service-assertion-signer");
const {
  AcceptedOfferHttpClient,
} = require("../dist/accepted-offer-http-client");
const {
  ForbiddenException,
} = require("../../contract/node_modules/@nestjs/common");
test("candidate Contract HTTP handoff journal and scoped reads use native boundaries without live authority claims", async (t) => {
  const u = new URL(process.env.CONTRACT_TEST_DATABASE_URL);
  assert.equal(u.pathname, "/gigzlk_contract_transport_test");
  const owner = new Pool({ connectionString: u.href });
  const schema = "http_contract_" + randomUUID().replaceAll("-", "");
  await owner.query("CREATE SCHEMA " + schema);
  u.searchParams.set("options", "-c search_path=" + schema);
  await applyMigrations({ connectionString: u.href });
  const pool = new Pool({ connectionString: u.href });
  const roles = {
    MARKETPLACE: ["ACCEPTED_OFFER_HANDOFF", "READ_HANDOFF_RESULT"],
    OPERATIONS: ["REPLACEMENT_CONTRACT_HANDOFF"],
    PAYMENT: ["READ_COMPLETION_EVIDENCE"],
    CHAT: ["READ_ASSIGNMENT_MEMBERSHIP"],
    NOTIFICATION: ["READ_ASSIGNMENT_MEMBERSHIP"],
  };
  const audience = "urn:gigzlk:test:contract-http";
  const registry = Object.entries(roles).map(([consumer, actions]) => {
    const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const issuer = "urn:gigzlk:test:" + consumer.toLowerCase();
    return {
      consumer,
      actions,
      identity: {
        issuer,
        subject: issuer,
        audience,
        keys: new Map([["fixture", keys.publicKey]]),
      },
      privateKey: keys.privateKey,
    };
  });
  const signer = (role, aud = audience) => {
    const r = registry.find((r) => r.consumer === role);
    return new MarketplaceServiceAssertionSigner(
      {
        issuer: r.identity.issuer,
        subject: r.identity.subject,
        audience: aud,
        kid: "fixture",
      },
      r.privateKey,
    );
  };
  let grantVersion = 1;
  let allowed = true,
    sourceAvailable = true,
    completionBad = false,
    notifyLeak = false;
  let membershipOverride, membershipFieldsOverride;
  const snapshots = new Map();
  const submission = randomUUID(),
    approval = randomUUID();
  let participant = randomUUID();
  let marketPool, marketOwner, persistedOffers;
  const source = {
    async resolveAcceptedOffer(id) {
      if (!sourceAvailable) throw Error("Synthetic source unavailable");
      if (snapshots.has(id)) return snapshots.get(id);
      return persistedOffers.acceptedOffer(id);
    },
  };
  const make = () => {
    const id = randomUUID();
    snapshots.set(id, {
      id,
      jobId: randomUUID(),
      applicationId: randomUUID(),
      publisherId: randomUUID(),
      workerId: randomUUID(),
      state: "ACCEPTED",
      revision: 2,
      jobRevision: 1,
      applicationRevision: 1,
      currency: "LKR",
      grossMinor: "1000",
      terms: "Synthetic owner evidence",
      acceptedAt: new Date().toISOString(),
    });
    return Object.freeze({
      requestKey: id,
      offerId: id,
      offerRevision: 2,
      contractRevision: 1,
    });
  };
  const grants = {
    async resolve(identity, action, resource) {
      assert.ok(Object.isFrozen(identity));
      assert.match(resource, /^[a-f0-9-]{36}$/);
      return {
        grantId: randomUUID(),
        keyId: identity.keyId,
        assertionId: identity.assertionId,
        grantVersion,
        grantIssuer: "urn:gigzlk:test:grants",
        callerIssuer: identity.issuer,
        callerSubject: identity.subject,
        audience: identity.audience,
        action,
        resource,
        issuedAtMs: Date.now(),
        expiresAtMs: identity.expiresAt * 1000,
        membershipFields:
          membershipFieldsOverride ??
          (identity.issuer.endsWith("notification")
            ? ["eligible"]
            : ["participantAccountIds"]),
        check(_phase, evidence) {
          assert.ok(Object.isFrozen(evidence));
          assert.equal(evidence.resource, resource);
          if (evidence.grantVersion !== grantVersion)
            throw new ForbiddenException({ code: "SERVICE_ACCESS_DENIED" });
          if (!allowed)
            throw new ForbiddenException({ code: "SERVICE_ACCESS_DENIED" });
        },
      };
    },
  };
  const owners = {
    async replacement() {
      assert.fail("Unapproved replacement source must not run");
    },
    async completion(_ctx, id, revision) {
      return {
        assignmentId: completionBad ? randomUUID() : id,
        contractRevision: revision,
        status: "APPROVED",
        submissionId: submission,
        submissionRevision: 1,
        approvalId: approval,
      };
    },
    async membership(ctx, id, revision) {
      if (membershipOverride) return membershipOverride(id, revision);
      return {
        assignmentId: id,
        contractRevision: revision,
        fields: ctx.issuer.endsWith("notification")
          ? notifyLeak
            ? { participantAccountIds: [participant] }
            : { eligible: true }
          : { participantAccountIds: [participant] },
      };
    },
  };
  const ops = registry.find((r) => r.consumer === "OPERATIONS");
  const lookup = createReviewedContractComposition(
    "REVIEWED_NON_PRODUCTION",
    ops.identity,
    {
      assertCurrent() {},
      assertReadAssignment() {
        throw new ForbiddenException();
      },
    },
  );
  const config = runtimeConfig({
    CONTRACT_DATABASE_URL: u.href,
    CORE_SPINE_RUNTIME_PROFILE: "REVIEWED_NON_PRODUCTION",
  });
  let app, disabled;
  const signal = () => new AbortController().signal;
  try {
    app = await createContractApp(config, {
      ...lookup,
      crossService() {
        return {
          audience,
          registrations: registry.map(({ privateKey: _privateKey, ...r }) => r),
          grants,
          source,
          owners,
        };
      },
    });
    await app.listen(0, "127.0.0.1");
    const base = await app.getUrl();
    const auth = signer("MARKETPLACE");
    const client = new AcceptedOfferHttpClient(
      "REVIEWED_NON_PRODUCTION",
      base,
      (s) => auth.issue(s),
      () => {},
    );
    const direct = async (role, path, method = "GET", body, key, extra = {}) =>
      fetch(base + path, {
        method,
        headers: {
          Authorization: "Bearer " + (await signer(role).issue(signal())),
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...(key ? { "Idempotency-Key": key } : {}),
          ...extra,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    let original, result;
    await t.test(
      "controls default disabled; explicit fixture activation creates one caller-scoped immutable result",
      async () => {
        const mu = new URL(process.env.MARKETPLACE_TEST_DATABASE_URL);
        assert.equal(mu.pathname, "/gigzlk_marketplace_test");
        marketOwner = new Pool({ connectionString: mu.href });
        const ms = "handoff_owner_" + randomUUID().replaceAll("-", "");
        await marketOwner.query("CREATE SCHEMA " + ms);
        mu.searchParams.set("options", "-c search_path=" + ms);
        await marketMigrations({ connectionString: mu.href });
        marketPool = new Pool({ connectionString: mu.href });
        await marketPool.query(
          "UPDATE marketplace_event_control SET enabled=true,retained_record_limit=100 WHERE id=true",
        );
        const publisher = { accountId: randomUUID(), audience: "MARKETPLACE" },
          worker = { accountId: randomUUID(), audience: "MARKETPLACE" };
        const job = await new JobPublication(marketPool).publish(publisher, {
          requestId: randomUUID(),
          title: "Real persisted owner",
          description: "Owned HTTP fixture",
          budgetMinor: 1000,
        });
        const application = await new ApplicationSubmission(marketPool).submit(
          worker,
          { jobId: job.id, message: "Accepted source" },
        );
        persistedOffers = new Offers(marketPool);
        const offer = await persistedOffers.create(publisher, {
          requestId: randomUUID(),
          applicationId: application.id,
          expectedJobRevision: 1,
          expectedApplicationRevision: 1,
          terms: "Original persisted terms",
          grossMinor: "1000",
          currency: "LKR",
          expiresAt: new Date(Date.now() + 60000).toISOString(),
        });
        await persistedOffers.decide(worker, offer.id, 1, "ACCEPT");
        participant = worker.accountId;
        original = await prepareAcceptedOfferHandoff(marketPool, offer.id, 1);
        assert.equal(
          (await client.submit(original)).status,
          "RECOVERY_PENDING",
        );
        assert.equal(
          (
            await pool.query(
              "SELECT count(*)::int n FROM contract_handoff_request",
            )
          ).rows[0].n,
          0,
        );
        await pool.query(
          "UPDATE contract_http_control SET enabled=true,retained_limit=100 WHERE id=true",
        );
        const [a, b] = await Promise.all([
          client.submit(original),
          client.submit(original),
        ]);
        assert.equal(a.status, "RECORDED");
        assert.deepEqual(a, b);
        result = a;
        assert.equal(
          (await pool.query("SELECT count(*)::int n FROM accepted_contract"))
            .rows[0].n,
          1,
        );
        assert.equal(
          (
            await pool.query(
              "SELECT count(*)::int n FROM contract_handoff_request",
            )
          ).rows[0].n,
          1,
        );
        const changed = await client.submit({ ...original, offerRevision: 3 });
        assert.equal(changed.status, "CONFLICT");
        sourceAvailable = false;
        assert.deepEqual(await client.reconcile(original), a);
        assert.deepEqual(await client.submit(original), a);
        sourceAvailable = true;
      },
    );
    await t.test(
      "registration version change during observed journal lock wait denies admission without mutation",
      async () => {
        const operation = make(),
          blocker = await pool.connect();
        let pending;
        try {
          await blocker.query("BEGIN");
          await blocker.query(
            "SELECT id FROM contract_http_control WHERE id=true FOR UPDATE",
          );
          const pid = (await blocker.query("SELECT pg_backend_pid() pid"))
            .rows[0].pid;
          pending = client.submit(operation);
          const deadline = Date.now() + 3000;
          for (;;) {
            const row = (
              await pool.query(
                "SELECT count(*)::int n FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid))",
                [pid],
              )
            ).rows[0];
            if (row.n > 0) break;
            assert.ok(Date.now() < deadline, "must observe control lock wait");
            await new Promise((r) => setTimeout(r, 5));
          }
          grantVersion++;
          await blocker.query("ROLLBACK");
          assert.equal((await pending).status, "RECOVERY_PENDING");
          assert.equal(
            (
              await pool.query(
                "SELECT count(*)::int n FROM contract_handoff_request WHERE request_key=$1",
                [operation.requestKey],
              )
            ).rows[0].n,
            0,
          );
        } finally {
          await blocker.query("ROLLBACK");
          blocker.release();
          if (pending) await pending;
        }
      },
    );
    await t.test(
      "lost response recovers the original key; unavailable/missing results never create another request",
      async () => {
        const operation = make();
        const real = global.fetch;
        let lose = true;
        global.fetch = async (...args) => {
          const response = await real(...args);
          if (lose && args[1]?.method === "POST") {
            lose = false;
            await response.arrayBuffer();
            throw Error("SYNTHETIC_RESPONSE_LOSS_AFTER_COMMIT");
          }
          return response;
        };
        try {
          assert.equal(
            (await client.submit(operation)).status,
            "RECOVERY_PENDING",
          );
        } finally {
          global.fetch = real;
        }
        assert.equal((await client.reconcile(operation)).status, "RECORDED");
        assert.equal(
          (await client.reconcile(make())).status,
          "RECOVERY_PENDING",
        );
        allowed = false;
        assert.equal(
          (await client.reconcile(operation)).status,
          "RECOVERY_PENDING",
        );
        allowed = true;
        assert.equal(
          (await pool.query("SELECT count(*)::int n FROM accepted_contract"))
            .rows[0].n,
          2,
        );
      },
    );
    await t.test(
      "read scopes have exact field disclosure and cannot invoke mutation or replacement",
      async () => {
        const id = result.assignmentId,
          revHeader = { "X-Contract-Revision": "1" };
        const c = await direct(
          "PAYMENT",
          "/internal/contracts/assignments/" + id + "/completion-evidence",
          "GET",
          undefined,
          undefined,
          revHeader,
        );
        assert.equal(c.status, 200);
        assert.equal((await c.json()).approvalId, approval);
        completionBad = true;
        assert.equal(
          (
            await direct(
              "PAYMENT",
              "/internal/contracts/assignments/" + id + "/completion-evidence",
              "GET",
              undefined,
              undefined,
              revHeader,
            )
          ).status,
          409,
        );
        completionBad = false;
        const chat = await direct(
          "CHAT",
          "/internal/contracts/assignments/" + id + "/membership",
          "GET",
          undefined,
          undefined,
          revHeader,
        );
        assert.deepEqual((await chat.json()).fields, {
          participantAccountIds: [participant],
        });
        const notify = await direct(
          "NOTIFICATION",
          "/internal/contracts/assignments/" + id + "/membership",
          "GET",
          undefined,
          undefined,
          revHeader,
        );
        assert.deepEqual((await notify.json()).fields, { eligible: true });
        notifyLeak = true;
        assert.equal(
          (
            await direct(
              "NOTIFICATION",
              "/internal/contracts/assignments/" + id + "/membership",
              "GET",
              undefined,
              undefined,
              revHeader,
            )
          ).status,
          503,
        );
        notifyLeak = false;
        const { requestKey, ...body } = original;
        assert.equal(
          (
            await direct(
              "PAYMENT",
              "/internal/contracts/handoff/accepted-offer",
              "POST",
              body,
              requestKey,
            )
          ).status,
          403,
        );
        const replacement = {
          ...body,
          originalAssignmentId: id,
          originalContractId: result.contractId,
          originalContractRevision: 1,
          replacementRequestId: randomUUID(),
        };
        assert.equal(
          (
            await direct(
              "OPERATIONS",
              "/internal/contracts/handoff/replacement",
              "POST",
              replacement,
              randomUUID(),
            )
          ).status,
          503,
        );
        assert.equal(
          (
            await direct(
              "OPERATIONS",
              "/internal/contracts/handoff/accepted-offer",
              "POST",
              body,
              requestKey,
            )
          ).status,
          403,
        );
      },
    );
    await t.test(
      "membership binds every collection to persisted parties and rejects duplicates without mutations",
      async () => {
        const id = result.assignmentId;
        const read = () =>
          direct(
            "CHAT",
            "/internal/contracts/assignments/" + id + "/membership",
            "GET",
            undefined,
            undefined,
            { "X-Contract-Revision": "1" },
          );
        const counts = async () =>
          (
            await pool.query(
              "SELECT (SELECT count(*)::int FROM accepted_contract) contracts, (SELECT count(*)::int FROM contract_handoff_request) requests, (SELECT count(*)::int FROM contract_event_outbox) events",
            )
          ).rows[0];
        const before = await counts();
        const foreign = randomUUID();
        try {
          for (const field of [
            "participantAccountIds",
            "recipientAccountIds",
          ]) {
            membershipFieldsOverride = [field];
            for (const ids of [[foreign], [participant, participant]]) {
              membershipOverride = (assignmentId, contractRevision) => ({
                assignmentId,
                contractRevision,
                fields: { [field]: ids },
              });
              const response = await read();
              assert.equal(response.status, 503);
              assert.deepEqual(await response.json(), {
                code: "MEMBERSHIP_UNAVAILABLE",
              });
            }
          }
          membershipFieldsOverride = ["participantAccountIds"];
          for (const invalid of [
            {
              assignmentId: randomUUID(),
              contractRevision: 1,
              fields: { participantAccountIds: [participant] },
            },
            {
              assignmentId: id,
              contractRevision: 2,
              fields: { participantAccountIds: [participant] },
            },
            {
              assignmentId: id,
              contractRevision: 1,
              fields: {
                participantAccountIds: [
                  { role: "publisher", accountId: participant },
                ],
              },
            },
          ]) {
            membershipOverride = () => invalid;
            const response = await read();
            assert.equal(response.status, 503);
            assert.deepEqual(await response.json(), {
              code: "MEMBERSHIP_UNAVAILABLE",
            });
          }
          // A party may legitimately appear once in each separately granted collection.
          membershipFieldsOverride = [
            "participantAccountIds",
            "recipientAccountIds",
          ];
          membershipOverride = (assignmentId, contractRevision) => ({
            assignmentId,
            contractRevision,
            fields: {
              participantAccountIds: [participant],
              recipientAccountIds: [participant],
            },
          });
          const good = await read();
          assert.equal(good.status, 200);
          assert.deepEqual((await good.json()).fields, {
            participantAccountIds: [participant],
            recipientAccountIds: [participant],
          });
          assert.deepEqual(await counts(), before);
        } finally {
          membershipOverride = undefined;
          membershipFieldsOverride = undefined;
        }
      },
    );
    await t.test(
      "missing independent grants and owner adapters cannot be enabled by profile/key possession",
      async () => {
        let gated;
        try {
          gated = await createContractApp(config, {
            ...lookup,
            crossService() {
              return {
                audience,
                registrations: registry.map(
                  ({ privateKey: _privateKey, ...r }) => r,
                ),
                source,
              };
            },
          });
          await gated.listen(0, "127.0.0.1");
          const r = await fetch(
            (await gated.getUrl()) +
              "/internal/contracts/handoff/results/" +
              original.requestKey,
            {
              headers: {
                Authorization: "Bearer " + (await auth.issue(signal())),
              },
            },
          );
          assert.equal(r.status, 503);
        } finally {
          if (gated) await gated.close();
        }
        let noOwner;
        try {
          noOwner = await createContractApp(config, {
            ...lookup,
            crossService() {
              return {
                audience,
                registrations: registry.map(
                  ({ privateKey: _privateKey, ...r }) => r,
                ),
                source,
                grants,
              };
            },
          });
          await noOwner.listen(0, "127.0.0.1");
          const r = await fetch(
            (await noOwner.getUrl()) +
              "/internal/contracts/assignments/" +
              result.assignmentId +
              "/completion-evidence",
            {
              headers: {
                Authorization:
                  "Bearer " + (await signer("PAYMENT").issue(signal())),
                "X-Contract-Revision": "1",
              },
            },
          );
          assert.equal(r.status, 503);
        } finally {
          if (noOwner) await noOwner.close();
        }
      },
    );
    await t.test(
      "replayed proof, wrong audience, duplicate JSON and disabled/production profiles deny",
      async () => {
        const key = original.requestKey,
          token = await auth.issue(signal()),
          path = "/internal/contracts/handoff/results/" + key;
        assert.equal(
          (
            await fetch(base + path, {
              headers: { Authorization: "Bearer " + token },
            })
          ).status,
          200,
        );
        assert.equal(
          (
            await fetch(base + path, {
              headers: { Authorization: "Bearer " + token },
            })
          ).status,
          401,
        );
        assert.equal(
          (
            await fetch(base + path, {
              headers: {
                Authorization:
                  "Bearer " +
                  (await signer("MARKETPLACE", "wrong-audience").issue(
                    signal(),
                  )),
              },
            })
          ).status,
          401,
        );
        const bad = await fetch(
          base + "/internal/contracts/handoff/accepted-offer",
          {
            method: "POST",
            headers: {
              Authorization: "Bearer " + (await auth.issue(signal())),
              "Content-Type": "application/json",
              "Idempotency-Key": key,
            },
            body:
              '{"offerId":"' +
              original.offerId +
              '","offerId":"' +
              randomUUID() +
              '","offerRevision":2,"contractRevision":1}',
          },
        );
        assert.equal(bad.status, 400);
        disabled = await createContractApp(
          runtimeConfig({ CONTRACT_DATABASE_URL: u.href }),
        );
        await disabled.listen(0, "127.0.0.1");
        assert.equal(
          (await fetch((await disabled.getUrl()) + path)).status,
          503,
        );
        assert.throws(() =>
          runtimeConfig({
            CONTRACT_DATABASE_URL: u.href,
            NODE_ENV: "production",
            CORE_SPINE_RUNTIME_PROFILE: "REVIEWED_NON_PRODUCTION",
          }),
        );
      },
    );
  } finally {
    if (disabled) await disabled.close();
    if (app) await app.close();
    if (marketPool) await marketPool.end();
    if (marketOwner) await marketOwner.end();
    await pool.end();
    await owner.end();
  }
});
