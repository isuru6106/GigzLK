import { test } from "node:test";
import assert from "node:assert/strict";
import {
  dashboardSelection,
  dashboardProject,
  nativeAssociations,
  readDashboard,
} from "../../lib/dashboard-records.ts";
const id = "11111111-1111-4111-8111-111111111111",
  other = "22222222-2222-4222-8222-222222222222",
  time = "2026-12-29T00:00:00.000Z";
const select = (path) =>
  dashboardSelection(new URL("https://fixture.test/api/v1/" + path));
test("dashboard routing permits only canonical bounded pagination and exact record selectors", () => {
  for (const p of [
    "publisher/jobs",
    "applications/me",
    "jobs/" + id + "/applications",
    "applications/" + id,
    "offers",
    "offers/" + id,
  ])
    assert.equal(select(p).limit, 20);
  for (const query of [
    "limit=0",
    "limit=101",
    "limit=01",
    "limit=20&limit=30",
    "accountId=" + id,
    "sort=id_asc",
    "after=not-uuid",
    "role=PUBLISHER",
    "status=OPEN",
  ])
    assert.throws(() => select("applications/me?" + query));
  assert.equal(select("offers?limit=100&after=" + id).limit, 100);
  assert.throws(() => select("offers/" + id + "?limit=20"));
  assert.throws(() => select("applications/INVALID"));
});
test("authorized empty pages differ from malformed, duplicate, unsorted and oversized pages", () => {
  const s = select("applications/me?limit=1"),
    row = {
      id,
      jobId: other,
      jobRevision: 1,
      revision: 1,
      state: "WITHDRAWN",
      submittedAt: time,
    };
  assert.deepEqual(dashboardProject(s, { items: [], nextCursor: null }), {
    items: [],
    nextCursor: null,
  });
  assert.deepEqual(
    dashboardProject(s, { items: [row], nextCursor: id }).items[0],
    row,
  );
  for (const value of [
    { items: [], nextCursor: id },
    { items: [row, row], nextCursor: null },
    { items: [{ ...row, applicantId: other }], nextCursor: null },
    {
      items: [{ ...row, submittedAt: "2026-02-30T00:00:00.000Z" }],
      nextCursor: null,
    },
  ])
    assert.throws(() => dashboardProject(s, value));
  assert.throws(() =>
    dashboardProject(select("applications/me?after=" + id), {
      items: [row],
      nextCursor: null,
    }),
  );
});
test("native ownership is checked before private owner fields, messages and offer terms are stripped", () => {
  const s = select("applications/me"),
    raw = {
      id,
      jobId: other,
      applicantId: id,
      message: "private-message",
      jobRevision: 1,
      revision: 2,
      state: "ACCEPTED",
      submittedAt: time,
    };
  assert.equal(
    nativeAssociations(s, { items: [raw], nextCursor: null }, id)[0]
      .applicantId,
    id,
  );
  assert.throws(() =>
    nativeAssociations(s, { items: [raw], nextCursor: null }, other),
  );
  const v = dashboardProject(s, { items: [raw], nextCursor: null }, true);
  assert.ok(!JSON.stringify(v).includes("private-message"));
  assert.ok(!("applicantId" in v.items[0]));
  const offer = {
    id,
    jobId: other,
    applicationId: other,
    publisherId: other,
    workerId: id,
    jobRevision: 1,
    applicationRevision: 2,
    revision: 1,
    state: "PENDING",
    grossMinor: "2147483647",
    currency: "LKR",
    expiresAt: time,
    acceptedAt: null,
    expired: true,
    terms: "private-terms",
  };
  const o = select("offers/" + id);
  assert.equal(nativeAssociations(o, offer, id)[0].workerId, id);
  assert.ok(
    !JSON.stringify(dashboardProject(o, offer, true)).includes("private-terms"),
  );
  assert.throws(() =>
    nativeAssociations(o, offer, "33333333-3333-4333-8333-333333333333"),
  );
  assert.throws(() => dashboardProject(o, { ...offer, grossMinor: "0" }, true));
  assert.throws(() =>
    dashboardProject(
      o,
      { ...offer, state: "ACCEPTED", acceptedAt: null },
      true,
    ),
  );
});
test("browser error mapping is fixed, concealed and never reflects raw backend errors", async () => {
  const s = select("applications/me");
  for (const [status, body, kind] of [
    [200, { items: [], nextCursor: null }, "success"],
    [401, { code: "SESSION_INVALID" }, "unauthorized"],
    [403, { code: "FORBIDDEN" }, "concealed"],
    [404, { code: "NOT_FOUND" }, "concealed"],
    [503, { code: "AUTH_UNAVAILABLE", recovery: "PENDING" }, "unavailable"],
    [503, { code: "DB_ERROR", message: "private-stack" }, "unavailable"],
  ]) {
    const value = await readDashboard(
      s,
      new AbortController().signal,
      async (path, options) => {
        assert.equal(path, "/api/v1/applications/me?limit=20");
        assert.equal(options.cache, "no-store");
        assert.equal(options.credentials, "same-origin");
        return Response.json(body, {
          status,
          headers: { "Cache-Control": "no-store" },
        });
      },
    );
    assert.equal(value.kind, kind);
    assert.ok(!JSON.stringify(value).includes("private-stack"));
  }
});
