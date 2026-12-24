import { test } from "node:test";
import assert from "node:assert/strict";
import { readFailure, learningSummary } from "../../lib/feature-read.ts";
import { createBrowserServices } from "../../../../packages/bff/browser.ts";
const id = "11111111-1111-4111-8111-111111111111";
test("feature failures expose only fixed local messages", () => {
  for (const kind of [
    "unauthorized",
    "forbidden",
    "invalid",
    "pending",
    "unavailable",
  ]) {
    const text = readFailure(kind);
    assert.ok(text.length > 20);
    assert.ok(!text.includes("private@example.test"));
  }
  assert.match(readFailure("unauthorized"), /401/);
  assert.match(readFailure("forbidden"), /403 FORBIDDEN/);
  assert.match(readFailure("unavailable"), /503 AUTH_UNAVAILABLE/);
});
test("Learning accepts known summary evidence and zero acknowledgements, not arbitrary state text", () => {
  const course = {
    id,
    state: "PUBLISHED",
    revision: "1",
    title: "A course",
    count: 2,
    evidence: "COURSE_CATALOG_ONLY",
  };
  assert.deepEqual(learningSummary(course, false), course);
  const progress = {
    id,
    state: "IN_PROGRESS",
    revision: "1",
    count: 0,
    evidence: "SELF_REPORTED_LESSON_ACKNOWLEDGEMENT",
  };
  assert.equal(learningSummary(progress, true).count, 0);
  for (const patch of [
    { state: "private-stack" },
    { count: -1 },
    { count: 51 },
    { count: undefined },
    { evidence: "VERIFIED_EMPLOYMENT" },
    { title: undefined },
  ])
    assert.throws(() => learningSummary({ ...course, ...patch }, false));
});
test("existing browser Learning projection rejects raw private fields", async () => {
  const client = createBrowserServices(async () =>
    Response.json({
      id,
      state: "PUBLISHED",
      revision: "1",
      title: "A course",
      count: 1,
      evidence: "COURSE_CATALOG_ONLY",
      lessons: [{ body: "private body" }],
      learnerId: id,
    }),
  );
  assert.deepEqual(await client.call("learning.course", { id }), {
    kind: "unavailable",
  });
});
test("Payment version zero and Chat empty/tombstone reads use existing browser contracts", async () => {
  const payment = {
    paymentId: id,
    assignmentId: id,
    grossMinor: "1000",
    currency: "LKR",
    holdActive: false,
    version: 0,
    fundedAt: null,
    approvedAt: null,
    releasedAt: null,
  };
  const p = await createBrowserServices(async () =>
    Response.json(payment),
  ).call("payments.read", { id });
  assert.equal(p.kind, "success");
  assert.equal(p.value.version, 0);
  assert.deepEqual(
    await createBrowserServices(async () => Response.json([])).call(
      "chat.history",
      { id },
    ),
    { kind: "success", value: [] },
  );
  const chat = await createBrowserServices(async () =>
    Response.json([
      {
        sequence: "1",
        senderId: id,
        text: null,
        createdAt: "2026-12-24T00:00:00.000Z",
      },
    ]),
  ).call("chat.history", { id });
  assert.equal(chat.kind, "success");
  assert.equal(chat.value[0].deleted, true);
});
