import "server-only";
import { isDeepStrictEqual } from "node:util";
import { DashboardError, dashboardPath, type Association } from "../../lib/dashboard-records.ts";
import { uuid } from "../../../../packages/bff/service-contracts.ts";
import type { Budget } from "../../../../packages/bff/internal-http.ts";
import type { LocalHostOptions } from "../auth/local-host-contract.ts";
import type { DashboardRecordsOptions, DashboardTicket, DashboardPermit } from "./dashboard-records.ts";

export type PublisherJobsRegistration = Readonly<{ issuerId: string; version: number; restoreEpoch: string }>;
export type PublisherJobsEvidence = Readonly<{
  registration: PublisherJobsRegistration; ticket: DashboardTicket;
  grantId: string; grantVersion: number;
}>;
// Trusted host ports, not browser claims or a new delegation wire format. A
// configured URL/profile is insufficient; independent current authority is mandatory.
export type PublisherJobsPorts = Readonly<{
  assertCurrent(registration: PublisherJobsRegistration): void;
  resolve(ticket: DashboardTicket, budget: Budget): Promise<PublisherJobsEvidence>;
  requireCurrent(evidence: PublisherJobsEvidence): void;
  owners(evidence: PublisherJobsEvidence, ids: readonly string[], budget: Budget): Promise<readonly Readonly<{ jobId: string; publisherAccountId: string }>[]>;
  requireDisclosure(evidence: PublisherJobsEvidence, budget: Budget): Promise<void>;
}>;
export type PublisherJobsOptions = Readonly<{
  profile: "REVIEWED_NON_PRODUCTION"; registration: PublisherJobsRegistration;
  origin: string; allowDisposableLoopback?: boolean; maxInFlight: number; ports: PublisherJobsPorts;
}>;
const deny = () => new DashboardError();
function sync(run: () => void) {
  const value: unknown = run();
  if (value !== undefined) {
    if (typeof (value as { then?: unknown })?.then === "function") void Promise.resolve(value).catch(() => {});
    throw deny();
  }
}
function freeze<T>(value: T): T {
  if (value && typeof value === "object") { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
}
function exact(value: object, keys: string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join() !== keys.sort().join()) throw deny();
}
export function createPublisherJobsDashboard(input: PublisherJobsOptions): DashboardRecordsOptions {
  if (input?.profile !== "REVIEWED_NON_PRODUCTION" || !["test", "development"].includes(process.env.NODE_ENV ?? "")) throw deny();
  const r = freeze({ ...input.registration }), p = input.ports;
  exact(r, ["issuerId", "version", "restoreEpoch"]);
  if (typeof r.issuerId !== "string" || !/^[\x21-\x7e]{1,255}$/.test(r.issuerId) ||
      !Number.isSafeInteger(r.version) || r.version < 1 || !uuid(r.restoreEpoch) || !p ||
      ["assertCurrent", "resolve", "requireCurrent", "owners", "requireDisclosure"].some(k => typeof Reflect.get(p, k) !== "function")) throw deny();
  const ports = { current: p.assertCurrent.bind(p), resolve: p.resolve.bind(p), require: p.requireCurrent.bind(p),
    owners: p.owners.bind(p), disclose: p.requireDisclosure.bind(p) };
  const current = () => { sync(() => ports.current(r)); };
  current();
  // createDashboardRecords defensively copies the permit. Original invocation
  // ticket identity ties that copy to immutable evidence without a request slot.
  const tickets = new WeakMap<DashboardTicket, PublisherJobsEvidence>();
  const evidence = (permit: DashboardPermit) => {
    current(); const e = tickets.get(permit.ticket);
    if (!e || !isDeepStrictEqual(permit.ticket, e.ticket) || permit.grantId !== e.grantId ||
        permit.grantVersion !== e.grantVersion || Date.now() >= e.ticket.expiresAt) throw deny();
    sync(() => ports.require(e)); current(); return e;
  };
  const authority: DashboardRecordsOptions["authority"] = {
    assertCurrent: current,
    async authorize(ticket, budget) {
      budget.assertCurrent(); current();
      if (ticket.action !== "READ_OWN_JOBS" || ticket.selection.kind !== "publisher.jobs" || !ticket.selection.list ||
          ticket.selection.id !== undefined || ticket.audience !== "MARKETPLACE" || ticket.method !== "GET" ||
          ticket.path !== "/internal/v1/marketplace" + dashboardPath(ticket.selection) || !uuid(ticket.accountId) ||
          !uuid(ticket.sessionId) || !uuid(ticket.invocationId) || !Number.isSafeInteger(ticket.expiresAt) || ticket.expiresAt <= Date.now()) throw new DashboardError(403);
      const raw = await ports.resolve(ticket, budget); budget.assertCurrent(); current();
      exact(raw, ["registration", "ticket", "grantId", "grantVersion"]);
      if (!isDeepStrictEqual(raw.registration, r) || !isDeepStrictEqual(raw.ticket, ticket) || !uuid(raw.grantId) ||
          !Number.isSafeInteger(raw.grantVersion) || raw.grantVersion < 1) throw deny();
      // Snapshot the original evidence before another asynchronous boundary.
      const e = freeze({ registration: r, ticket: structuredClone(ticket), grantId: raw.grantId, grantVersion: raw.grantVersion });
      const permit = Object.freeze({ ticket, grantId: e.grantId, grantVersion: e.grantVersion });
      tickets.set(ticket, e); evidence(permit); return permit;
    },
    requireCurrent(permit) { evidence(permit); },
    async requireAssociation(permit, rows: readonly Association[], budget) {
      const e = evidence(permit); budget.assertCurrent();
      const ids = Object.freeze(rows.map(row => {
        if (!uuid(row.id) || row.publisherId !== e.ticket.accountId) throw deny();
        return row.id;
      }));
      if (ids.length > e.ticket.selection.limit || new Set(ids).size !== ids.length) throw deny();
      const owners = await ports.owners(e, ids, budget); budget.assertCurrent(); evidence(permit);
      if (!Array.isArray(owners) || owners.length !== ids.length) throw deny();
      const seen = new Set<string>();
      for (const row of owners) {
        exact(row, ["jobId", "publisherAccountId"]);
        if (!ids.includes(row.jobId) || seen.has(row.jobId) || row.publisherAccountId !== e.ticket.accountId) throw deny();
        seen.add(row.jobId);
      }
    },
    async requireDisclosure(permit, budget) {
      const e = evidence(permit); budget.assertCurrent();
      await ports.disclose(e, budget); budget.assertCurrent(); evidence(permit);
    },
  };
  return Object.freeze({ origin: input.origin, allowDisposableLoopback: input.allowDisposableLoopback,
    maxInFlight: input.maxInFlight, authority: Object.freeze(authority) });
}

// Explicit host attachment through the EXISTING optional dashboardRecords port.
// Normal startup is unchanged. Reject accidental broad/competing composition.
export function bindPublisherJobsDashboard(host: LocalHostOptions, input: PublisherJobsOptions): LocalHostOptions {
  if (host.dashboardRecords) throw deny();
  return Object.freeze({ ...host, dashboardRecords: createPublisherJobsDashboard(input) });
}
