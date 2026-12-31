import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DashboardError } from "../../lib/dashboard-records.ts";
import { createDashboardRecords } from "./dashboard-records.ts";
import { createPublisherJobsDashboard, bindPublisherJobsDashboard, type PublisherJobsOptions, type PublisherJobsEvidence } from "./publisher-jobs-authority.ts";
import type { LocalHostOptions } from "../auth/local-host-contract.ts";

function fixture() {
  const account = randomUUID(), job = randomUUID(), registration = { issuerId: "fixture-marketplace-owner-policy", version: 1, restoreEpoch: randomUUID() };
  let revoked = false, withdrawn = false, calls = 0, associations = 0;
  let reply = { items: [] as Record<string, unknown>[], nextCursor: null };
  const selected = { binding: { callerIssuer: "fixture-bff", serviceAudience: "fixture-auth", application: "MARKETPLACE",
    contextBinding: "context", operationId: "operation", bffEpoch: "epoch", selectionGeneration: 1, operationFence: 1,
    admission: { namespaceId: randomUUID(), epoch: randomUUID(), attemptComponent: randomUUID(), attemptId: randomUUID() } },
    authenticatedContextId: "context", authenticatedEpoch: "epoch", accessToken: "synthetic-server-token", sessionId: randomUUID(),
    accessExpiresAt: Date.now() + 60000, sessionExpiresAt: Date.now() + 60000, operationId: "operation" } as const;
  const current = (e?: PublisherJobsEvidence) => { if (revoked || withdrawn || (e && e.registration.issuerId !== registration.issuerId)) throw new DashboardError(); };
  const options: PublisherJobsOptions = { profile: "REVIEWED_NON_PRODUCTION", registration, origin: "https://native.example.invalid", maxInFlight: 2,
    ports: { assertCurrent() { current(); }, async resolve(ticket) { return { registration, ticket, grantId: randomUUID(), grantVersion: 1 }; },
      requireCurrent: current, async owners(e, ids) { associations++; current(e); return ids.map(jobId => ({ jobId, publisherAccountId: account })); },
      async requireDisclosure(e) { current(e); } } };
  const session = async () => ({ accountId: account, selected, sessionExpiresAt: selected.sessionExpiresAt });
  const request = (path = "publisher/jobs") => new Request("https://localhost:18444/api/v1/" + path);
  const fetcher: typeof fetch = async () => { calls++; return Response.json(reply, { headers: { "Cache-Control": "no-store" } }); };
  return { account, job, options, session, request, fetcher, revoke() { revoked = true; }, withdraw() { withdrawn = true; }, calls: () => calls,
    associations: () => associations, populate(foreign = false) { reply = { items: [{ id: job, publisherId: foreign ? randomUUID() : account,
      title: "Owner job", description: "Private owner record", budgetMinor: 100, revision: 1, state: "CLOSED", publishedAt: "2026-12-01T00:00:00.000Z" }], nextCursor: null }; } };
}
const withTestProfile = async (run: () => Promise<void>) => {
  const old = process.env.NODE_ENV; Reflect.set(process.env, "NODE_ENV", "test");
  try { await run(); } finally { if (old === undefined) Reflect.deleteProperty(process.env, "NODE_ENV"); else Reflect.set(process.env, "NODE_ENV", old); }
};

test("READ_OWN_JOBS binding: explicit owner scope, closed history and authorized empty pages", () => withTestProfile(async () => {
  const f = fixture(), options = createPublisherJobsDashboard(f.options);
  const read = createDashboardRecords(options, f.session, "https://localhost:18444", f.fetcher);
  let result = await read(f.request()); assert.equal(result.status, 200); assert.deepEqual(await result.json(), { items: [], nextCursor: null });
  assert.equal(f.associations(), 1, "empty page still independently checks list-scope association");
  f.populate(); result = await read(f.request()); assert.equal(result.status, 200);
  const body = await result.json(); assert.equal(body.items[0].state, "CLOSED"); assert.equal(Object.hasOwn(body.items[0], "publisherId"), false);
  for (const path of ["applications/me", "offers", "jobs/" + f.job + "/applications"]) assert.equal((await read(f.request(path))).status, 403);
  assert.equal(f.calls(), 2); assert.equal((await read(f.request("publisher/jobs?accountId=" + f.account))).status, 400);
}));
test("foreign owner-list rows and unavailable owner source fail 503, never empty or partial", () => withTestProfile(async () => {
  for (const mode of ["foreign", "missing-owner", "dependency"] as const) {
    const f = fixture(); f.populate(mode === "foreign");
    const ports = { ...f.options.ports, ...(mode === "missing-owner" ? { async owners() { return []; } } : {}),
      ...(mode === "dependency" ? { async owners() { throw Error("private provider detail"); } } : {}) };
    const read = createDashboardRecords(createPublisherJobsDashboard({ ...f.options, ports }), f.session, "https://localhost:18444", f.fetcher);
    const result = await read(f.request()); assert.equal(result.status, 503); assert.deepEqual(await result.json(), { code: "AUTH_UNAVAILABLE", recovery: "PENDING" });
  }
}));
test("revocation while owner lookup waits and final disclosure withdrawal withhold results", () => withTestProfile(async () => {
  for (const stage of ["lookup", "disclosure"] as const) {
    const f = fixture(); f.populate(); let release!: () => void, started!: () => void;
    const waiting = new Promise<void>(resolve => { started = resolve; }), hold = new Promise<void>(resolve => { release = resolve; });
    const ports = { ...f.options.ports,
      async owners(e: PublisherJobsEvidence, ids: readonly string[]) { if (stage === "lookup") { started(); await hold; } return ids.map(jobId => ({ jobId, publisherAccountId: e.ticket.accountId })); },
      async requireDisclosure() { if (stage === "disclosure") { started(); await hold; } } };
    const read = createDashboardRecords(createPublisherJobsDashboard({ ...f.options, ports }), f.session, "https://localhost:18444", f.fetcher);
    const result = read(f.request()); await waiting; f.revoke(); release(); assert.equal((await result).status, 503);
  }
}));
test("registration/grant substitution, asynchronous local authority and production deny", () => withTestProfile(async () => {
  for (const mode of ["issuer", "version", "account", "async"] as const) {
    const f = fixture(); const ports = { ...f.options.ports,
      async resolve(ticket: PublisherJobsEvidence["ticket"]) { return { registration: { ...f.options.registration, ...(mode === "issuer" ? { issuerId: "forged" } : {}), ...(mode === "version" ? { version: 2 } : {}) },
        ticket: mode === "account" ? { ...ticket, accountId: randomUUID() } : ticket, grantId: randomUUID(), grantVersion: 1 }; },
      ...(mode === "async" ? { requireCurrent: (() => Promise.resolve()) as unknown as (e: PublisherJobsEvidence) => void } : {}) };
    const read = createDashboardRecords(createPublisherJobsDashboard({ ...f.options, ports }), f.session, "https://localhost:18444", f.fetcher);
    assert.equal((await read(f.request())).status, 503); assert.equal(f.calls(), 0);
  }
  const f = fixture(); f.withdraw(); assert.throws(() => createPublisherJobsDashboard(f.options));
  Reflect.set(process.env, "NODE_ENV", "production"); assert.throws(() => createPublisherJobsDashboard(fixture().options));
}));
test("explicit host composition uses existing optional dashboardRecords and refuses competing authority", () => withTestProfile(async () => {
  const f = fixture(), host = {} as LocalHostOptions;
  assert.equal(host.dashboardRecords, undefined);
  const bound = bindPublisherJobsDashboard(host, f.options); assert.ok(bound.dashboardRecords); assert.equal(host.dashboardRecords, undefined);
  assert.throws(() => bindPublisherJobsDashboard(bound, f.options));
}));
test("concurrent invocations keep independently revocable grant identities", () => withTestProfile(async () => {
  const f = fixture(), revoked = new Set<string>(), grants: string[] = [];
  let release!: () => void, both!: () => void, lookups = 0;
  const hold = new Promise<void>(resolve => { release = resolve; }), ready = new Promise<void>(resolve => { both = resolve; });
  const ports = { ...f.options.ports,
    async resolve(ticket: PublisherJobsEvidence["ticket"]) { const grantId = randomUUID(); grants.push(grantId); return { ticket, registration: f.options.registration, grantId, grantVersion: 1 }; },
    requireCurrent(e: PublisherJobsEvidence) { if (revoked.has(e.grantId)) throw new DashboardError(); },
    async owners() { if (++lookups === 2) both(); await hold; return []; } };
  const read = createDashboardRecords(createPublisherJobsDashboard({ ...f.options, ports }), f.session, "https://localhost:18444", f.fetcher);
  const results = [read(f.request()), read(f.request())]; await ready; revoked.add(grants[0]); release();
  assert.deepEqual((await Promise.all(results)).map(response => response.status), [503, 200]);
}));
