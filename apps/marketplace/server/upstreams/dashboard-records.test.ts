import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import {
  createDashboardRecords,
  type DashboardRecordsOptions,
  type DashboardSession,
  type DashboardPermit,
} from "./dashboard-records.ts";
import { DashboardError } from "../../lib/dashboard-records.ts";
const id = "11111111-1111-4111-8111-111111111111",
  other = "22222222-2222-4222-8222-222222222222";
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
function fixture() {
  let calls = 0,
    revoked = false,
    disclosed = 0,
    associated = 0,
    status = 200;
  let body: unknown = { items: [], nextCursor: null };
  const selected = {
    binding: {
      callerIssuer: "test-bff",
      serviceAudience: "auth-test",
      application: "MARKETPLACE",
      contextBinding: "original",
      operationId: "original-operation",
      bffEpoch: "epoch",
      selectionGeneration: 1,
      operationFence: 1,
      admission: {
        namespaceId: id,
        epoch: id,
        attemptComponent: id,
        attemptId: id,
      },
    },
    authenticatedContextId: "context",
    authenticatedEpoch: "epoch",
    accessToken: "synthetic-local-token",
    sessionId: id,
    accessExpiresAt: Date.now() + 60000,
    sessionExpiresAt: Date.now() + 60000,
    operationId: "original-operation",
  } as const;
  const session: DashboardSession = {
    accountId: id,
    selected,
    sessionExpiresAt: Date.now() + 60000,
  };
  type MutableAuthority = {
    -readonly [
      K in keyof DashboardRecordsOptions["authority"]
    ]: DashboardRecordsOptions["authority"][K];
  };
  const authority: MutableAuthority = {
    assertCurrent() {
      if (revoked) throw new DashboardError();
    },
    async authorize(ticket) {
      return { ticket, grantId: other, grantVersion: 1 };
    },
    requireCurrent() {
      if (revoked) throw new DashboardError();
    },
    async requireAssociation() {
      associated++;
    },
    async requireDisclosure() {
      disclosed++;
    },
  };
  const options = {
    origin: "http://127.0.0.1:19999",
    allowDisposableLoopback: true,
    maxInFlight: 2,
    authority,
  } satisfies DashboardRecordsOptions;
  const read = async () => session;
  const fetcher: typeof fetch = async (url, init) => {
    calls++;
    assert.match(
      String(url),
      /^http:\/\/127.0.0.1:19999\/internal\/v1\/marketplace\//,
    );
    assert.equal(
      (init?.headers as Record<string, string>).authorization,
      "Bearer synthetic-local-token",
    );
    return json(body, status);
  };
  return {
    options,
    read,
    fetcher,
    session,
    calls: () => calls,
    disclosed: () => disclosed,
    associated: () => associated,
    revoke: () => {
      revoked = true;
    },
    reply: (value: unknown, code = 200) => {
      body = value;
      status = code;
    },
  };
}
const request = (path = "applications/me") =>
  new Request("https://localhost:18444/api/v1/" + path);
test("independent action grant authorizes empty self page, never browser identity or profile facts", async () => {
  const f = fixture(),
    handle = createDashboardRecords(
      f.options,
      f.read,
      "https://localhost:18444",
      f.fetcher,
    );
  const res = await handle(request());
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { items: [], nextCursor: null });
  assert.equal(f.associated(), 1);
  assert.equal(f.disclosed(), 1);
  const bad = await handle(request("applications/me?accountId=" + other));
  assert.equal(bad.status, 400);
  assert.equal(f.calls(), 1);
  f.options.authority.authorize = async () => {
    throw new DashboardError(403);
  }; // Existing binding methods were snapshotted.
  const denied = createDashboardRecords(
    f.options,
    f.read,
    "https://localhost:18444",
    f.fetcher,
  );
  assert.equal((await denied(request())).status, 403);
  assert.equal(f.calls(), 1);
});
test("mismatched or absent grants, async current authority, revoked grants and changed session fail closed", async () => {
  for (const mode of ["grant", "async", "revoked", "session"] as const) {
    const f = fixture();
    let reads = 0;
    if (mode === "grant")
      f.options.authority.authorize = async (ticket) => ({
        ticket: { ...ticket, accountId: other },
        grantId: other,
        grantVersion: 1,
      });
    if (mode === "async")
      f.options.authority.requireCurrent = (() =>
        Promise.resolve()) as () => void;
    if (mode === "revoked") f.revoke();
    const reader = async () =>
      ++reads > 1 && mode === "session"
        ? { ...f.session, accountId: other }
        : f.session;
    assert.equal(
      (
        await createDashboardRecords(
          f.options,
          reader,
          "https://localhost:18444",
          f.fetcher,
        )(request())
      ).status,
      503,
    );
    assert.equal(f.calls(), 0);
  }
});
test("projection conceals owner fields only after captured persisted association checks", async () => {
  const f = fixture();
  f.reply({
    items: [
      {
        id,
        jobId: other,
        applicantId: id,
        message: "private message",
        jobRevision: 1,
        revision: 1,
        state: "SUBMITTED",
        submittedAt: "2026-12-29T00:00:00.000Z",
      },
    ],
    nextCursor: null,
  });
  let observed = "";
  f.options.authority.requireAssociation = async (permit, rows) => {
    assert.equal(permit.ticket.accountId, id);
    observed = rows[0].applicantId!;
  };
  const response = await createDashboardRecords(
    f.options,
    f.read,
    "https://localhost:18444",
    f.fetcher,
  )(request());
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.equal(observed, id);
  assert.ok(!text.includes("applicantId"));
  assert.ok(!text.includes("private message"));
  const g = fixture();
  g.reply({
    items: [{ id, jobId: other, applicantId: other }],
    nextCursor: null,
  });
  assert.equal(
    (
      await createDashboardRecords(
        g.options,
        g.read,
        "https://localhost:18444",
        g.fetcher,
      )(request())
    ).status,
    503,
  );
});
test("publisher application empty page still requires exact job ownership and current disclosure", async () => {
  for (const deny of ["association", "disclosure"] as const) {
    const f = fixture();
    f.options.authority.authorize = async (ticket) => {
      assert.equal(ticket.action, "READ_APPLICATIONS");
      assert.equal(ticket.selection.id, id);
      return { ticket, grantId: other, grantVersion: 1 };
    };
    if (deny === "association")
      f.options.authority.requireAssociation = async () => {
        throw new DashboardError(404);
      };
    else
      f.options.authority.requireDisclosure = async () => {
        throw new DashboardError();
      };
    assert.equal(
      (
        await createDashboardRecords(
          f.options,
          f.read,
          "https://localhost:18444",
          f.fetcher,
        )(request("jobs/" + id + "/applications"))
      ).status,
      deny === "association" ? 404 : 503,
    );
  }
});
test("native user denials and concealed 404 differ from proof/outage failures without raw text", async () => {
  for (const [status, code, expected] of [
    [401, "SESSION_INVALID", 401],
    [401, "SERVICE_AUTH_INVALID", 503],
    [403, "FORBIDDEN", 403],
    [403, "SERVICE_ACCESS_DENIED", 503],
    [404, "OFFER_NOT_FOUND", 404],
    [503, "MARKETPLACE_UNAVAILABLE", 503],
  ] as const) {
    const f = fixture();
    f.reply({ code, message: "private DB text" }, status);
    const response = await createDashboardRecords(
      f.options,
      f.read,
      "https://localhost:18444",
      f.fetcher,
    )(request("offers/" + id));
    assert.equal(response.status, expected);
    assert.ok(!(await response.text()).includes("private"));
  }
});
test("post-IO grant revocation, malformed/oversized JSON and missing no-store withhold disclosure", async () => {
  const f = fixture(),
    fetcher: typeof fetch = async () => {
      f.revoke();
      return json({ items: [], nextCursor: null });
    };
  assert.equal(
    (
      await createDashboardRecords(
        f.options,
        f.read,
        "https://localhost:18444",
        fetcher,
      )(request())
    ).status,
    503,
  );
  for (const response of [
    new Response("bad", {
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "application/json",
      },
    }),
    json({ padding: "x".repeat(131073) }),
    Response.json({ items: [], nextCursor: null }),
  ]) {
    const g = fixture();
    assert.equal(
      (
        await createDashboardRecords(
          g.options,
          g.read,
          "https://localhost:18444",
          async () => response,
        )(request())
      ).status,
      503,
    );
  }
});
test("real loopback HTTP uses native exact route and owner association, no browser header identity", async () => {
  const server = createServer((req, res) => {
    assert.equal(req.url, "/internal/v1/marketplace/publisher/jobs?limit=20");
    assert.equal(req.headers["x-account-id"], undefined);
    res.writeHead(200, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(
      JSON.stringify({
        items: [
          {
            id,
            publisherId: id,
            title: "Owned closed job",
            description: "Existing record",
            state: "CLOSED",
            revision: 2,
            budgetMinor: 100,
            publishedAt: "2026-12-29T00:00:00.000Z",
          },
        ],
        nextCursor: null,
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const f = fixture(),
      address = server.address() as { port: number };
    const handle = createDashboardRecords(
      { ...f.options, origin: "http://127.0.0.1:" + address.port },
      f.read,
      "https://localhost:18444",
    );
    const res = await handle(
      new Request("https://localhost:18444/api/v1/publisher/jobs", {
        headers: { "x-account-id": other },
      }),
    );
    assert.equal(res.status, 200);
    assert.ok(!(await res.text()).includes("publisherId"));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
test("timeout stays unavailable and retains capacity until ignored-abort authorization settles", async () => {
  const f = fixture();
  f.options.maxInFlight = 1;
  let release!: (permit: DashboardPermit) => void,
    permit!: DashboardPermit,
    entered!: () => void;
  const ready = new Promise<void>((resolve) => {
    entered = resolve;
  });
  f.options.authority.authorize = async (ticket) => {
    permit = { ticket, grantId: other, grantVersion: 1 };
    entered();
    return new Promise<DashboardPermit>((resolve) => {
      release = resolve;
    });
  };
  const handle = createDashboardRecords(
      f.options,
      f.read,
      "https://localhost:18444",
      f.fetcher,
    ),
    pending = handle(request());
  await ready;
  assert.equal((await pending).status, 503);
  assert.equal((await handle(request())).status, 503);
  assert.equal(f.calls(), 0);
  release(permit);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(f.calls(), 0);
});
test("inherited coordinator horizon denies expired work before session or upstream acquisition", async () => {
  const f = fixture();
  let sessions = 0;
  const handle = createDashboardRecords(
    f.options,
    async () => {
      sessions++;
      return f.session;
    },
    "https://localhost:18444",
    f.fetcher,
  );
  assert.equal((await handle(request(), performance.now() - 1)).status, 503);
  assert.equal(sessions, 0);
  assert.equal(f.calls(), 0);
});
