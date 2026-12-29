import "server-only";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { sameBinding } from "../auth/orchestrator.ts";
import type { LocalSelected } from "../auth/local-host-contract.ts";
import type { Budget } from "../../../../packages/bff/internal-http.ts";
import { uuid } from "../../../../packages/bff/service-contracts.ts";
import {
  DashboardError,
  dashboardSelection,
  dashboardPath,
  dashboardJson,
  dashboardProject,
  nativeAssociations,
  type Selection,
  type Association,
} from "../../lib/dashboard-records.ts";
export type DashboardSession = Readonly<{
  accountId: string;
  selected: LocalSelected;
  sessionExpiresAt: number;
}>;
export type DashboardTicket = Readonly<{
  invocationId: string;
  accountId: string;
  sessionId: string;
  contextId: string;
  epoch: string;
  binding: LocalSelected["binding"];
  selection: Selection;
  action: "READ_OWN_JOBS" | "READ_APPLICATIONS";
  audience: "MARKETPLACE";
  method: "GET";
  path: string;
  expiresAt: number;
}>;
export type DashboardPermit = Readonly<{
  ticket: DashboardTicket;
  grantId: string;
  grantVersion: number;
}>;
export type DashboardRecordsOptions = Readonly<{
  origin: string;
  allowDisposableLoopback?: boolean;
  maxInFlight: number;
  // Independent current action/resource policy, never profile eligibility.
  authority: Readonly<{
    assertCurrent(): void;
    authorize(
      ticket: DashboardTicket,
      budget: Budget,
    ): Promise<DashboardPermit>;
    requireCurrent(permit: DashboardPermit): void;
    // Must independently verify persisted job ownership for publisher application
    // scopes, including empty pages, and application detail's publisher branch.
    requireAssociation(
      permit: DashboardPermit,
      rows: readonly Association[],
      budget: Budget,
    ): Promise<void>;
    requireDisclosure(permit: DashboardPermit, budget: Budget): Promise<void>;
  }>;
}>;
const response = (status: number) =>
  Response.json(
    status === 503
      ? { code: "AUTH_UNAVAILABLE", recovery: "PENDING" }
      : {
          code:
            status === 400
              ? "INVALID_REQUEST"
              : status === 401
                ? "SESSION_INVALID"
                : status === 403
                  ? "FORBIDDEN"
                  : "NOT_FOUND",
        },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
function sync(run: () => void) {
  const v: unknown = run();
  if (v !== undefined) {
    if (typeof (v as { then?: unknown })?.then === "function")
      void Promise.resolve(v).catch(() => {});
    throw new DashboardError();
  }
}
function metadata(b: LocalSelected["binding"]): LocalSelected["binding"] {
  return Object.freeze({
    callerIssuer: b.callerIssuer,
    serviceAudience: b.serviceAudience,
    application: b.application,
    contextBinding: b.contextBinding,
    bffEpoch: b.bffEpoch,
    operationId: b.operationId,
    selectionGeneration: b.selectionGeneration,
    operationFence: b.operationFence,
    admission: Object.freeze({
      namespaceId: b.admission.namespaceId,
      epoch: b.admission.epoch,
      attemptComponent: b.admission.attemptComponent,
      attemptId: b.admission.attemptId,
    }),
  });
}
export function createDashboardRecords(
  options: DashboardRecordsOptions,
  readSession: (request: Request, budget: Budget) => Promise<DashboardSession>,
  configuredOrigin: string,
  fetcher: typeof fetch = fetch,
) {
  const url = new URL(options.origin),
    a = options.authority;
  if (
    url.origin !== options.origin ||
    url.username ||
    url.password ||
    (url.protocol !== "https:" &&
      !(
        options.allowDisposableLoopback &&
        url.protocol === "http:" &&
        ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
      )) ||
    !Number.isInteger(options.maxInFlight) ||
    options.maxInFlight < 1 ||
    options.maxInFlight > 16 ||
    !a ||
    [
      "assertCurrent",
      "authorize",
      "requireCurrent",
      "requireAssociation",
      "requireDisclosure",
    ].some((k) => typeof Reflect.get(a, k) !== "function")
  )
    throw new DashboardError();
  const origin = url.origin,
    limit = options.maxInFlight,
    authority = Object.freeze({
      assertCurrent: a.assertCurrent.bind(a),
      authorize: a.authorize.bind(a),
      requireCurrent: a.requireCurrent.bind(a),
      requireAssociation: a.requireAssociation.bind(a),
      requireDisclosure: a.requireDisclosure.bind(a),
    });
  let inFlight = 0;
  return async (
    request: Request,
    deadline = performance.now() + 5000,
  ): Promise<Response> => {
    let selection: Selection;
    try {
      if (request.method !== "GET" || request.body)
        throw new DashboardError(400);
      selection = dashboardSelection(new URL(request.url));
      if (
        ![null, configuredOrigin].includes(request.headers.get("origin")) ||
        ![null, "same-origin"].includes(request.headers.get("sec-fetch-site"))
      )
        throw new DashboardError(403);
    } catch (error) {
      return response(error instanceof DashboardError ? error.status : 400);
    }
    if (inFlight >= limit) return response(503);
    inFlight++;
    const controller = new AbortController(),
      signal = AbortSignal.any([controller.signal, request.signal]),
      end = Math.min(deadline, performance.now() + 5000);
    const budget: Budget = Object.freeze({
      signal,
      assertCurrent() {
        if (signal.aborted || performance.now() >= end)
          throw new DashboardError();
        sync(authority.assertCurrent);
      },
      remainingMs() {
        this.assertCurrent();
        return Math.max(0, end - performance.now());
      },
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const work = (async () => {
      try {
        budget.assertCurrent();
        const first = await readSession(request, budget);
        budget.assertCurrent();
        const token = first.selected.accessToken;
        if (
          !uuid(first.accountId) ||
          !uuid(first.selected.sessionId) ||
          first.selected.binding.application !== "MARKETPLACE"
        )
          throw new DashboardError();
        const ticket: DashboardTicket = Object.freeze({
          invocationId: randomUUID(),
          accountId: first.accountId,
          sessionId: first.selected.sessionId,
          contextId: first.selected.authenticatedContextId,
          epoch: first.selected.authenticatedEpoch,
          binding: metadata(first.selected.binding),
          selection,
          action:
            selection.kind === "publisher.jobs"
              ? "READ_OWN_JOBS"
              : "READ_APPLICATIONS",
          audience: "MARKETPLACE",
          method: "GET",
          path: "/internal/v1/marketplace" + dashboardPath(selection),
          expiresAt: Math.min(
            Date.now() + Math.floor(budget.remainingMs()),
            first.selected.accessExpiresAt,
            first.sessionExpiresAt,
          ),
        });
        const sessionCurrent = async () => {
          const latest = await readSession(request, budget);
          budget.assertCurrent();
          if (
            latest.accountId !== ticket.accountId ||
            latest.selected.sessionId !== ticket.sessionId ||
            latest.selected.accessToken !== token ||
            latest.selected.authenticatedContextId !== ticket.contextId ||
            latest.selected.authenticatedEpoch !== ticket.epoch ||
            !sameBinding(latest.selected.binding, ticket.binding) ||
            latest.selected.accessExpiresAt < ticket.expiresAt ||
            latest.sessionExpiresAt < ticket.expiresAt ||
            Date.now() >= ticket.expiresAt
          )
            throw new DashboardError();
        };
        if (
          !Number.isSafeInteger(ticket.expiresAt) ||
          ticket.expiresAt <= Date.now()
        )
          throw new DashboardError();
        const supplied = await authority.authorize(ticket, budget);
        budget.assertCurrent();
        if (
          !supplied ||
          !isDeepStrictEqual(supplied.ticket, ticket) ||
          !uuid(supplied.grantId) ||
          !Number.isSafeInteger(supplied.grantVersion) ||
          supplied.grantVersion < 1
        )
          throw new DashboardError();
        const permit = Object.freeze({
          ticket,
          grantId: supplied.grantId,
          grantVersion: supplied.grantVersion,
        });
        const current = () => {
          budget.assertCurrent();
          if (Date.now() >= ticket.expiresAt) throw new DashboardError();
          sync(() => authority.requireCurrent(permit));
        };
        await sessionCurrent();
        current();
        const res = await fetcher(origin + ticket.path, {
          method: "GET",
          credentials: "omit",
          redirect: "error",
          cache: "no-store",
          signal,
          headers: {
            authorization: "Bearer " + token,
            accept: "application/json",
            "accept-encoding": "identity",
          },
        });
        current();
        const native = await dashboardJson(res, signal);
        current();
        if (res.status !== 200) {
          await authority.requireDisclosure(permit, budget);
          current();
          await sessionCurrent();
          current();
          const code = (native as { code?: unknown })?.code;
          if (res.status === 401 && code === "SESSION_INVALID")
            throw new DashboardError(401);
          if (
            (res.status === 403 &&
              !["SERVICE_ACCESS_DENIED", "SERVICE_AUTH_INVALID"].includes(
                String(code),
              )) ||
            res.status === 404
          )
            throw new DashboardError(res.status);
          throw new DashboardError();
        }
        const associations = nativeAssociations(
          selection,
          native,
          ticket.accountId,
        );
        await authority.requireAssociation(permit, associations, budget);
        current();
        const projected = dashboardProject(selection, native, true);
        await authority.requireDisclosure(permit, budget);
        current();
        await sessionCurrent();
        current();
        return Response.json(projected, {
          headers: {
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      } catch (error) {
        return response(
          error instanceof DashboardError &&
            [400, 401, 403, 404].includes(error.status)
            ? error.status
            : 503,
        );
      }
    })();
    // Preserve capacity until underlying work settles even when callbacks/fetch
    // ignore abort. Late results never become browser success or replacement.
    void work.then(
      () => {
        inFlight--;
      },
      () => {
        inFlight--;
      },
    );
    try {
      return await Promise.race([
        work,
        new Promise<Response>((resolve) => {
          timer = setTimeout(
            () => {
              controller.abort();
              resolve(response(503));
            },
            Math.max(1, Math.floor(end - performance.now())),
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  };
}
