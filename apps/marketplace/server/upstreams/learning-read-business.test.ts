import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import {
  createServiceBff,
  type BffDependencies,
} from "../../../../packages/bff/http.ts";
import { createInternalClients } from "../../../../packages/bff/internal-http.ts";
import { WireError } from "../../../../packages/bff/service-contracts.ts";
import {
  bindLearningReadBusiness,
  createLearningReadBinding,
  type LearningReadOptions,
  type LearningReadTicket,
  type LearningReadSession,
  type LearningReadAction,
} from "./learning-read-business.ts";
const course = randomUUID(),
  alice = randomUUID(),
  bob = randomUUID(),
  origin = "https://localhost:18444";
const opaque = () => randomBytes(32).toString("base64url");
function session(learnerId: string): LearningReadSession {
  const end = Date.now() + 60000;
  return {
    learnerId,
    sessionExpiresAt: end,
    selected: {
      binding: {
        callerIssuer: "fixture-bff",
        serviceAudience: "fixture-auth",
        application: "MARKETPLACE",
        contextBinding: opaque(),
        bffEpoch: opaque(),
        operationId: randomUUID(),
        selectionGeneration: 0,
        operationFence: 1,
        admission: {
          namespaceId: randomUUID(),
          epoch: randomUUID(),
          attemptComponent: randomUUID(),
          attemptId: randomUUID(),
        },
      },
      authenticatedContextId: opaque(),
      authenticatedEpoch: opaque(),
      sessionId: randomUUID(),
      operationId: randomUUID(),
      accessToken: "server-only-" + opaque(),
      accessExpiresAt: end,
      sessionExpiresAt: end,
    },
  };
}
async function fixture(
  holdIssue?: Promise<void>,
  onIssue: () => void = () => {},
) {
  const people = { alice: session(alice), bob: session(bob) },
    grants = new Map<string, LearningReadTicket>();
  let revoked = false,
    disclosureRevoked = false,
    available = true,
    delay = 0,
    wrongGrant = false,
    asyncCurrent = false,
    status = 200,
    body: unknown,
    afterRead: () => void = () => {},
    nativeCalls = 0,
    issued = 0;
  const observed: Record<string, unknown>[] = [];
  const server = createServer((req, res) => {
    nativeCalls++;
    const ticket = grants.get(req.headers.authorization ?? "");
    observed.push({ ...req.headers });
    res.setHeader("content-type", "application/json");
    res.statusCode = status;
    const data =
      body ??
      (req.url?.endsWith("/progress")
        ? {
            courseId: course,
            learnerId: ticket?.learnerId,
            revision: 3,
            status: "IN_PROGRESS",
            acknowledgedLessons:
              ticket?.learnerId === alice
                ? ["private-ack"]
                : ["private-ack", "another-private-ack"],
            evidence: "SELF_REPORTED_LESSON_ACKNOWLEDGEMENT",
            private: "hidden",
          }
        : {
            id: course,
            state: "PUBLISHED",
            revision: 2,
            title: "Course",
            lessons: [
              {
                id: randomUUID(),
                body: "private lesson body",
                answerKey: "private answer",
              },
            ],
            private: "hidden",
          });
    afterRead();
    res.end(typeof data === "string" ? data : JSON.stringify(data));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const options: LearningReadOptions = {
    upstream: {
      origin: "http://127.0.0.1:" + (server.address() as { port: number }).port,
      allowDisposableLoopback: true,
      timeoutMs: 500,
      maxInFlight: 2,
      failureThreshold: 10,
      cooldownMs: 100,
    },
    registration: {
      id: "learning-registration",
      version: 1,
      issuer: "fixture-bff",
      subject: "fixture-bff",
      audience: "fixture-learning",
      authAudience: "fixture-auth",
      callerScope: "marketplace-learning-read-v1",
      restoreEpoch: randomUUID(),
    },
    credentialTimeoutMs: 100,
    authority: {
      assertCurrent() {
        if (!available) throw Error("Missing independent registration");
      },
      async issue(ticket, secret, budget) {
        issued++;
        assert.ok(Object.isFrozen(ticket));
        assert.ok(Object.isFrozen(ticket.binding.admission));
        assert.ok(Object.isFrozen(ticket.actions));
        assert.equal(
          secret,
          people[ticket.learnerId === alice ? "alice" : "bob"].selected
            .accessToken,
        );
        assert.ok(budget.remainingMs() > 0);
        if (delay) await new Promise((done) => setTimeout(done, delay));
        if (holdIssue) await holdIssue;
        onIssue();
        const authorization = "Bearer proof-" + ticket.invocationId;
        grants.set(authorization, ticket);
        return {
          evidence: {
            ticket: wrongGrant ? { ...ticket, learnerId: bob } : ticket,
            delegationId: "registered-delegation",
            delegationVersion: 1,
          },
          credentials: {
            authorization,
            serviceAssertion: "fixture-service-assertion",
          },
        };
      },
      requireCurrent(_e, action: LearningReadAction) {
        if (disclosureRevoked && action === "DISCLOSE")
          throw new WireError(401);
        if (asyncCurrent) return Promise.resolve() as unknown as void;
      },
    },
  };
  const binding = createLearningReadBinding(
    options,
    "fixture-bff",
    "fixture-auth",
  );
  const denied = async (): Promise<never> => {
    throw Error("Base cannot authorize Learning");
  };
  const base: BffDependencies = {
    origin,
    audience: "MARKETPLACE",
    timeoutMs: 1000,
    assertReady() {},
    clients: createInternalClients({}),
    authority: {
      resolve: denied,
      requireCsrf: denied,
      csrfToken: denied,
      credentials: denied,
      requireDisclosure: denied,
      beginMutation: denied,
    },
  };
  const handler = (enabled = true) =>
    createServiceBff(
      bindLearningReadBusiness(
        base,
        enabled ? binding : undefined,
        async (request) => {
          if (revoked) throw new WireError(401);
          const person = request.headers.get("cookie");
          if (person !== "alice" && person !== "bob") throw new WireError(401);
          return people[person];
        },
      ),
    );
  const get = (person = "alice", suffix = "", query = "") =>
    handler()(
      new Request(
        origin + "/api/v1/learning/courses/" + course + suffix + query,
        {
          headers: {
            cookie: person,
            origin,
            "x-learner-id": bob,
            "x-role": "ADMIN",
            authorization: "Bearer browser-untrusted",
          },
        },
      ),
      ["learning", "courses", course, ...(suffix ? ["progress"] : [])],
    );
  return {
    options,
    base,
    binding,
    handler,
    get,
    people,
    grants,
    observed,
    calls: () => ({ nativeCalls, issued }),
    set(
      value: Partial<{
        revoked: boolean;
        disclosureRevoked: boolean;
        available: boolean;
        delay: number;
        wrongGrant: boolean;
        asyncCurrent: boolean;
        status: number;
        body: unknown;
        afterRead: () => void;
      }>,
    ) {
      if (value.revoked !== undefined) revoked = value.revoked;
      if (value.disclosureRevoked !== undefined)
        disclosureRevoked = value.disclosureRevoked;
      if (value.available !== undefined) available = value.available;
      if (value.delay !== undefined) delay = value.delay;
      if (value.wrongGrant !== undefined) wrongGrant = value.wrongGrant;
      if (value.asyncCurrent !== undefined) asyncCurrent = value.asyncCurrent;
      if (value.status !== undefined) status = value.status;
      if ("body" in value) body = value.body;
      if (value.afterRead) afterRead = value.afterRead;
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}
test("Learning read business projects only unchanged DomainSummary fields", async () => {
  const f = await fixture();
  try {
    assert.deepEqual(await (await f.get()).json(), {
      id: course,
      state: "PUBLISHED",
      revision: "2",
      title: "Course",
      count: 1,
      evidence: "COURSE_CATALOG_ONLY",
    });
    assert.deepEqual(await (await f.get("alice", "/progress")).json(), {
      id: course,
      state: "IN_PROGRESS",
      revision: "3",
      count: 1,
      evidence: "SELF_REPORTED_LESSON_ACKNOWLEDGEMENT",
    });
    for (const headers of f.observed) {
      assert.equal(headers.cookie, undefined);
      assert.equal(headers["x-learner-id"], undefined);
      assert.equal(headers["x-role"], undefined);
      assert.notEqual(headers.authorization, "Bearer browser-untrusted");
    }
  } finally {
    await f.close();
  }
});
test("Learning learner identity comes from current server custody, never query/header overrides", async () => {
  const f = await fixture();
  try {
    assert.equal((await (await f.get("alice", "/progress")).json()).count, 1);
    assert.equal((await (await f.get("bob", "/progress")).json()).count, 2);
    const before = f.calls().nativeCalls;
    assert.equal(
      (await f.get("alice", "/progress", "?learnerId=" + bob)).status,
      400,
    );
    assert.equal(f.calls().nativeCalls, before);
    f.set({
      body: {
        courseId: course,
        learnerId: bob,
        revision: 1,
        status: "IN_PROGRESS",
        acknowledgedLessons: [],
        evidence: "SELF_REPORTED_LESSON_ACKNOWLEDGEMENT",
      },
    });
    assert.equal((await f.get("alice", "/progress")).status, 503);
  } finally {
    await f.close();
  }
});
test("absent binding, unconfirmed/invalid custody, revoked session and current-registration loss stay 503", async () => {
  const f = await fixture();
  try {
    assert.equal((await f.get("unknown")).status, 503);
    f.set({ revoked: true });
    assert.equal((await f.get()).status, 503);
    f.set({ revoked: false, available: false });
    assert.equal((await f.get()).status, 503);
    const request = new Request(origin + "/api/v1/learning/courses/" + course, {
      headers: { cookie: "alice" },
    });
    assert.equal(
      (await f.handler(false)(request, ["learning", "courses", course])).status,
      503,
    );
    assert.deepEqual(f.calls(), { nativeCalls: 0, issued: 0 });
  } finally {
    await f.close();
  }
});
test("wrong delegation echo, async current authority and bounded signing failure never dispatch", async () => {
  const f = await fixture();
  try {
    f.set({ wrongGrant: true });
    assert.equal((await f.get()).status, 503);
    f.set({ wrongGrant: false, asyncCurrent: true });
    assert.equal((await f.get()).status, 503);
    f.set({ asyncCurrent: false, delay: 180 });
    assert.equal((await f.get()).status, 503);
    await new Promise((done) => setTimeout(done, 200));
    assert.equal(f.calls().nativeCalls, 0);
  } finally {
    await f.close();
  }
});
test("Learning genuine upstream session denial and unavailable/malformed upstream responses never become empty success", async () => {
  const f = await fixture();
  try {
    for (const [status, body] of [
      [401, { code: "SESSION_INVALID" }],
      [401, { code: "SERVICE_AUTH_INVALID" }],
      [503, { code: "DOMAIN_UNAVAILABLE" }],
      [500, {}],
      [200, "{"],
      [200, {}],
    ] as const) {
      f.set({ status, body });
      const response = await f.get();
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), {
        code: "AUTH_UNAVAILABLE",
        recovery: "PENDING",
      });
    }
  } finally {
    await f.close();
  }
});
test("revocation during upstream wait withholds DomainSummary at final disclosure", async () => {
  for (const kind of ["session", "disclosure"] as const) {
    const f = await fixture();
    try {
      f.set({
        afterRead() {
          f.set(
            kind === "session"
              ? { revoked: true }
              : { disclosureRevoked: true },
          );
        },
      });
      assert.equal((await f.get()).status, 503);
    } finally {
      await f.close();
    }
  }
});
test("Learning binding does not grant lists, lesson bodies, badge reads or mutations", async () => {
  const f = await fixture();
  try {
    for (const [method, path] of [
      ["GET", ["learning", "courses"]],
      ["GET", ["learning", "courses", course, "lessons"]],
      ["GET", ["learning", "badges", course]],
      ["POST", ["learning", "courses", course, "enrolments"]],
    ] as [string, string[]][]) {
      assert.equal(
        (
          await f.handler()(
            new Request(origin + "/api/v1/" + path.join("/"), {
              method,
              headers: { cookie: "alice", origin },
            }),
            path,
          )
        ).status,
        503,
      );
    }
    assert.deepEqual(f.calls(), { nativeCalls: 0, issued: 0 });
  } finally {
    await f.close();
  }
});
test("concurrent Learning requests retain separate original learner/action associations", async () => {
  const f = await fixture();
  try {
    const [course, progress] = await Promise.all([
      f.get("alice"),
      f.get("bob", "/progress"),
    ]);
    assert.equal(course.status, 200);
    assert.equal(progress.status, 200);
    assert.equal((await progress.json()).count, 2);
    assert.equal(
      new Set([...f.grants.values()].map((t) => t.invocationId)).size,
      2,
    );
    assert.equal(
      new Set([...f.grants.values()].map((t) => t.learnerId)).size,
      2,
    );
  } finally {
    await f.close();
  }
});
test("issuer capacity stays occupied after caller timeout until underlying grant work settles", async () => {
  let release!: () => void;
  const wait = new Promise<void>((done) => {
      release = done;
    }),
    f = await fixture(wait);
  try {
    const first = f.get(),
      second = f.get("bob");
    while (f.calls().issued < 2)
      await new Promise((done) => setImmediate(done));
    assert.equal((await f.get()).status, 503);
    assert.equal(f.calls().issued, 2);
    await Promise.all([first, second]);
    assert.equal((await f.get()).status, 503);
    assert.equal(f.calls().issued, 2);
    release();
    await new Promise((done) => setImmediate(done));
    assert.equal((await f.get()).status, 200);
  } finally {
    release();
    await f.close();
  }
});
test("session revoked during signing cannot dispatch an authorized-looking credential", async () => {
  const f: Awaited<ReturnType<typeof fixture>> = await fixture(undefined, () =>
    f.set({ revoked: true }),
  );
  try {
    assert.equal((await f.get()).status, 503);
    assert.equal(f.calls().nativeCalls, 0);
  } finally {
    await f.close();
  }
});
test("native redacted progress DTO remains valid without exposing or requiring a learner field", async () => {
  const f = await fixture();
  try {
    f.set({
      body: {
        courseId: course,
        revision: 1,
        status: "IN_PROGRESS",
        acknowledgedLessons: [],
        evidence: "SELF_REPORTED_LESSON_ACKNOWLEDGEMENT",
      },
    });
    const response = await f.get("alice", "/progress");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      id: course,
      state: "IN_PROGRESS",
      revision: "1",
      count: 0,
      evidence: "SELF_REPORTED_LESSON_ACKNOWLEDGEMENT",
    });
  } finally {
    await f.close();
  }
});
