import { test } from "node:test";
import assert from "node:assert/strict";
import { createAnonymousJobs } from "./anonymous-jobs.ts";
const id = "00000000-0000-4000-8000-000000000001";
const job = {
  id,
  title: "Public",
  description: "Safe",
  budgetMinor: 1000,
  state: "OPEN",
  revision: 1,
  publishedAt: "2026-12-18T00:00:00.000Z",
};
test("anonymous BFF projects public fields and never forwards credentials", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string | URL | Request, options?: RequestInit) => {
      assert.equal(
        String(url),
        "http://127.0.0.1:3012/public/v1/marketplace/jobs?q=design&limit=1",
      );
      assert.equal(options?.credentials, "omit");
      assert.deepEqual(options?.headers, { Accept: "application/json" });
      return Response.json({
        items: [{ ...job, publisherId: "PRIVATE" }],
        nextCursor: null,
      });
    },
  );
  const response = await createAnonymousJobs("http://127.0.0.1:3012")(
    new Request("http://localhost/api/v1/jobs?q=design&limit=1", {
      headers: { cookie: "private", authorization: "Bearer private" },
    }),
    ["jobs"],
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { items: [job], nextCursor: null });
});
test("anonymous BFF rejects invalid pagination before network and never accepts writes", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    throw Error();
  });
  const handler = createAnonymousJobs("http://localhost:3012");
  for (const q of [
    "limit=0",
    "limit=101",
    "limit=1&limit=2",
    "after=BAD",
    "extra=1",
  ])
    assert.equal(
      (await handler(new Request("http://localhost/jobs?" + q), ["jobs"]))
        .status,
      400,
    );
  assert.equal(
    (
      await handler(new Request("http://localhost/jobs", { method: "POST" }), [
        "jobs",
      ])
    ).status,
    405,
  );
  assert.equal(calls, 0);
});
test("anonymous BFF closed, malformed and unavailable reads fail safely", async (t) => {
  const handler = createAnonymousJobs("http://localhost:3012");
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ ...job, state: "CLOSED" }),
  );
  const r = await handler(new Request("http://localhost/jobs/" + id), [
    "jobs",
    id,
  ]);
  assert.equal(r.status, 503);
  assert.deepEqual(await r.json(), { code: "JOBS_UNAVAILABLE" });
  assert.equal(
    (
      await createAnonymousJobs()(new Request("http://localhost/jobs"), [
        "jobs",
      ])
    ).status,
    503,
  );
});
