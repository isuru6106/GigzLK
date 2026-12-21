import "server-only";
import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  createInternalClients,
  type Budget,
  type ServiceCredentials,
  type UpstreamConfiguration,
} from "../../../../packages/bff/internal-http.ts";
import type {
  BffDependencies,
  ClientContext,
} from "../../../../packages/bff/http.ts";
import {
  requestSpec,
  WireError,
  uuid,
  type Operation,
} from "../../../../packages/bff/service-contracts.ts";
import type { LocalSelected } from "../auth/local-host-contract.ts";
import { sameBinding } from "../auth/orchestrator.ts";

export type LearningReadOperation = "learning.course" | "learning.progress";
export type LearningReadAction = "READ" | "READ_PROGRESS" | "DISCLOSE";
// Trusted server-port association, NOT a new accepting wire proof. The receiving
// #368 admission must independently verify and retain this exact delegation.
export type LearningReadRegistration = Readonly<{
  id: string;
  version: number;
  issuer: string;
  subject: string;
  audience: string;
  authAudience: string;
  callerScope: string;
  restoreEpoch: string;
}>;
export type LearningReadSession = Readonly<{
  selected: LocalSelected;
  learnerId: string;
  sessionExpiresAt: number;
}>;
export type LearningReadTicket = Readonly<{
  invocationId: string;
  registration: LearningReadRegistration;
  binding: LocalSelected["binding"];
  authenticatedContextId: string;
  authenticatedEpoch: string;
  method: "GET";
  path: string;
  courseId: string;
  actions: readonly LearningReadAction[];
  learnerId: string;
  sessionId: string;
  accessExpiresAt: number;
  sessionExpiresAt: number;
  issuedAt: number;
  expiresAt: number;
}>;
export type LearningReadEvidence = Readonly<{
  ticket: LearningReadTicket;
  delegationId: string;
  delegationVersion: number;
}>;
export type LearningReadOptions = Readonly<{
  upstream: UpstreamConfiguration;
  registration: LearningReadRegistration;
  credentialTimeoutMs: number;
  authority: Readonly<{
    // Authorize exact captured custody/resource/actions and issue fresh credentials
    // against an independent retained grant/replay association. No browser token.
    issue(
      ticket: LearningReadTicket,
      serverAccessToken: string,
      budget: Budget,
    ): Promise<
      Readonly<{
        evidence: LearningReadEvidence;
        credentials: ServiceCredentials;
      }>
    >;
    requireCurrent(
      evidence: LearningReadEvidence,
      action: LearningReadAction,
    ): void;
    assertCurrent(): void;
  }>;
}>;
type SessionReader = (
  request: Request,
  budget: Budget,
) => Promise<LearningReadSession>;
const reference = (v: unknown): v is string =>
  typeof v === "string" && /^[\x21-\x7e]{1,255}$/.test(v);
const isRead = (op: Operation): op is LearningReadOperation =>
  op === "learning.course" || op === "learning.progress";
function local(check: () => void) {
  const result: unknown = check();
  if (result !== undefined) {
    if (typeof (result as { then?: unknown })?.then === "function")
      void Promise.resolve(result).catch(() => {});
    throw new WireError();
  }
}
function bounded<T>(work: Promise<T>, budget: Budget, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      budget.signal.removeEventListener("abort", stop);
      reject(new WireError());
    };
    const timer = setTimeout(
      stop,
      Math.max(1, Math.floor(Math.min(ms, budget.remainingMs()))),
    );
    budget.signal.addEventListener("abort", stop, { once: true });
    work.then(
      (value) => {
        clearTimeout(timer);
        budget.signal.removeEventListener("abort", stop);
        try {
          budget.assertCurrent();
          resolve(value);
        } catch {
          reject(new WireError());
        }
      },
      () => {
        clearTimeout(timer);
        budget.signal.removeEventListener("abort", stop);
        reject(new WireError());
      },
    );
    if (budget.signal.aborted) stop();
  });
}
function sameSession(ticket: LearningReadTicket, session: LearningReadSession) {
  return (
    sameBinding(ticket.binding, session.selected.binding) &&
    ticket.authenticatedContextId === session.selected.authenticatedContextId &&
    ticket.authenticatedEpoch === session.selected.authenticatedEpoch &&
    ticket.learnerId === session.learnerId &&
    ticket.sessionId === session.selected.sessionId &&
    session.selected.accessExpiresAt >= ticket.expiresAt &&
    session.sessionExpiresAt >= ticket.expiresAt
  );
}
export function createLearningReadBinding(
  options: LearningReadOptions,
  callerIssuer: string,
  authAudience: string,
) {
  if (
    !options?.registration ||
    !options.authority ||
    !["issue", "requireCurrent", "assertCurrent"].every(
      (key) => typeof Reflect.get(options.authority, key) === "function",
    )
  )
    throw new WireError();
  const r = options.registration;
  const registration = Object.freeze({
      id: r.id,
      version: r.version,
      issuer: r.issuer,
      subject: r.subject,
      audience: r.audience,
      authAudience: r.authAudience,
      callerScope: r.callerScope,
      restoreEpoch: r.restoreEpoch,
    }),
    timeout = options.credentialTimeoutMs;
  if (
    ![
      registration.id,
      registration.issuer,
      registration.subject,
      registration.audience,
      registration.authAudience,
      registration.callerScope,
    ].every(reference) ||
    registration.issuer !== callerIssuer ||
    registration.authAudience !== authAudience ||
    registration.audience === authAudience ||
    ["MARKETPLACE", "marketplace", "ADMIN", "admin"].includes(
      registration.audience,
    ) ||
    ["MARKETPLACE", "marketplace", "ADMIN", "admin"].includes(
      registration.authAudience,
    ) ||
    !uuid(registration.restoreEpoch) ||
    !Number.isSafeInteger(registration.version) ||
    registration.version < 1 ||
    !Number.isSafeInteger(timeout) ||
    timeout < 1 ||
    timeout > 3000
  )
    throw new WireError();
  const issuePort = options.authority.issue.bind(options.authority),
    requireCurrent = options.authority.requireCurrent.bind(options.authority),
    assertCurrent = options.authority.assertCurrent.bind(options.authority);
  const clients = createInternalClients({
    learning: Object.freeze({ ...options.upstream }),
  });
  const limit = options.upstream.maxInFlight;
  let pending = 0;
  const issue: typeof issuePort = async (...args) => {
    if (pending >= limit) throw new WireError();
    pending++;
    // A caller timeout is not settlement: retain issuer capacity until the
    // underlying registered grant/signing work actually resolves or rejects.
    try {
      return await issuePort(...args);
    } finally {
      pending--;
    }
  };
  return Object.freeze({
    registration,
    timeout,
    clients,
    issue,
    requireCurrent,
    assertCurrent,
  });
}
type ReadBinding = ReturnType<typeof createLearningReadBinding>;
// Called by business() for EACH BFF invocation, retaining shared client capacity/
// circuit state while keeping all learner/session/delegation evidence private.
export function bindLearningReadBusiness(
  base: BffDependencies,
  learning: ReadBinding | undefined,
  readSession: SessionReader,
): BffDependencies {
  let captured:
    | Readonly<{
        request: Request;
        operation: LearningReadOperation;
        ticket: LearningReadTicket;
      }>
    | undefined;
  let evidence: LearningReadEvidence | undefined,
    credential: ServiceCredentials | undefined,
    claimed = false,
    issued = false;
  const current = () => {
    try {
      local(base.assertReady.bind(base));
      if (!learning) throw new WireError();
      local(learning.assertCurrent);
    } catch {
      throw new WireError();
    }
  };
  const requireTicket = (context: ClientContext, operation: Operation) => {
    current();
    if (
      !captured ||
      context.audience !== "MARKETPLACE" ||
      context.contextId !== captured.ticket.invocationId ||
      operation !== captured.operation ||
      captured.ticket.expiresAt <= Date.now()
    )
      throw new WireError();
    return captured;
  };
  const check = (action: LearningReadAction) => {
    current();
    if (!captured || !evidence || captured.ticket.expiresAt <= Date.now())
      throw new WireError();
    try {
      local(() => learning!.requireCurrent(evidence!, action));
    } catch {
      throw new WireError();
    }
    current();
  };
  return Object.freeze({
    ...base,
    authority: {
      async resolve(request, audience, budget) {
        const url = new URL(request.url),
          match = /^\/api\/v1\/learning\/courses\/([^/]+)(\/progress)?$/.exec(
            url.pathname,
          );
        if (request.method !== "GET" || !match)
          return base.authority.resolve(request, audience, budget);
        if (claimed) throw new WireError();
        claimed = true;
        current();
        if (
          base.audience !== "MARKETPLACE" ||
          audience !== "MARKETPLACE" ||
          url.search ||
          request.body
        )
          throw new WireError(url.search ? 400 : 503);
        if (
          ![null, base.origin].includes(request.headers.get("origin")) ||
          ![null, "same-origin"].includes(request.headers.get("sec-fetch-site"))
        )
          throw new WireError(403);
        const operation: LearningReadOperation = match[2]
            ? "learning.progress"
            : "learning.course",
          spec = requestSpec(operation, { id: match[1] });
        let session: LearningReadSession;
        try {
          session = await bounded(
            readSession(request, budget),
            budget,
            budget.remainingMs(),
          );
        } catch {
          throw new WireError();
        }
        current();
        const now = Date.now(),
          end = Math.min(
            now + 30000,
            now + Math.floor(budget.remainingMs()),
            session.selected.accessExpiresAt,
            session.sessionExpiresAt,
          );
        if (
          !uuid(session.learnerId) ||
          !uuid(session.selected.sessionId) ||
          !Number.isSafeInteger(end) ||
          end <= now
        )
          throw new WireError();
        const b = session.selected.binding;
        const ticket: LearningReadTicket = Object.freeze({
          invocationId: randomBytes(16).toString("hex"),
          registration: learning!.registration,
          binding: Object.freeze({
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
          }),
          authenticatedContextId: session.selected.authenticatedContextId,
          authenticatedEpoch: session.selected.authenticatedEpoch,
          method: "GET",
          path: spec.path,
          courseId: match[1],
          actions: Object.freeze([
            operation === "learning.course" ? "READ" : "READ_PROGRESS",
            "DISCLOSE",
          ] as LearningReadAction[]),
          learnerId: session.learnerId,
          sessionId: session.selected.sessionId,
          accessExpiresAt: session.selected.accessExpiresAt,
          sessionExpiresAt: session.sessionExpiresAt,
          issuedAt: now,
          expiresAt: end,
        });
        captured = Object.freeze({ request, operation, ticket });
        return { contextId: ticket.invocationId, audience: "MARKETPLACE" };
      },
      requireCsrf: (request, context, budget) =>
        base.authority.requireCsrf(request, context, budget),
      csrfToken: (context, budget) => base.authority.csrfToken(context, budget),
      beginMutation: (context, operation, input, budget) =>
        base.authority.beginMutation(context, operation, input, budget),
      async credentials(context, operation, input, budget) {
        if (!isRead(operation))
          return base.authority.credentials(context, operation, input, budget);
        const call = requireTicket(context, operation);
        if (issued) throw new WireError();
        issued = true;
        if (!isDeepStrictEqual(input, { id: call.ticket.courseId }))
          throw new WireError();
        let session: LearningReadSession;
        try {
          session = await bounded(
            readSession(call.request, budget),
            budget,
            budget.remainingMs(),
          );
        } catch {
          throw new WireError();
        }
        if (!sameSession(call.ticket, session)) throw new WireError();
        const controller = new AbortController(),
          deadline =
            performance.now() +
            Math.min(
              learning!.timeout,
              budget.remainingMs(),
              call.ticket.expiresAt - Date.now(),
            );
        const abort = () => controller.abort();
        budget.signal.addEventListener("abort", abort, { once: true });
        const timer = setTimeout(
          abort,
          Math.max(1, deadline - performance.now()),
        );
        const scoped: Budget = {
          signal: controller.signal,
          remainingMs: () =>
            Math.min(
              deadline - performance.now(),
              budget.remainingMs(),
              call.ticket.expiresAt - Date.now(),
            ),
          assertCurrent() {
            budget.assertCurrent();
            controller.signal.throwIfAborted();
            current();
            if (call.ticket.expiresAt <= Date.now()) throw new WireError();
          },
        };
        try {
          scoped.assertCurrent();
          const result = await bounded(
            learning!.issue(call.ticket, session.selected.accessToken, scoped),
            scoped,
            scoped.remainingMs(),
          );
          if (
            !result?.evidence ||
            !isDeepStrictEqual(result.evidence.ticket, call.ticket) ||
            !reference(result.evidence.delegationId) ||
            !Number.isSafeInteger(result.evidence.delegationVersion) ||
            result.evidence.delegationVersion < 1
          )
            throw new WireError();
          evidence = Object.freeze({
            ticket: call.ticket,
            delegationId: result.evidence.delegationId,
            delegationVersion: result.evidence.delegationVersion,
          });
          const c = result.credentials;
          if (
            !c ||
            typeof c.authorization !== "string" ||
            !/^Bearer [\x21-\x7e]{1,4096}$/.test(c.authorization) ||
            (c.serviceAssertion !== undefined &&
              (typeof c.serviceAssertion !== "string" ||
                !/^[\x21-\x7e]{1,8192}$/.test(c.serviceAssertion)))
          )
            throw new WireError();
          credential = Object.freeze({
            authorization: c.authorization,
            ...(c.serviceAssertion === undefined
              ? {}
              : { serviceAssertion: c.serviceAssertion }),
          });
          let latest: LearningReadSession;
          try {
            latest = await bounded(
              readSession(call.request, scoped),
              scoped,
              scoped.remainingMs(),
            );
          } catch {
            throw new WireError();
          }
          if (!sameSession(call.ticket, latest)) throw new WireError();
          check(call.ticket.actions[0]);
          check("DISCLOSE");
          return credential;
        } finally {
          clearTimeout(timer);
          budget.signal.removeEventListener("abort", abort);
          controller.abort();
        }
      },
      async requireDisclosure(context, operation, budget) {
        if (!isRead(operation))
          return base.authority.requireDisclosure(context, operation, budget);
        const call = requireTicket(context, operation);
        check("DISCLOSE");
        let session: LearningReadSession;
        try {
          session = await bounded(
            readSession(call.request, budget),
            budget,
            budget.remainingMs(),
          );
        } catch {
          throw new WireError();
        }
        if (!sameSession(call.ticket, session)) throw new WireError();
        check("DISCLOSE");
        budget.assertCurrent();
      },
    },
    clients: {
      inventory: () =>
        Object.freeze([
          ...base.clients.inventory(),
          ...(learning?.clients.inventory() ?? []),
        ]),
      async call(operation, input, budget, credentials, validateResponse) {
        if (!isRead(operation))
          return base.clients.call(
            operation,
            input,
            budget,
            credentials,
            validateResponse,
          );
        current();
        if (
          !captured ||
          operation !== captured.operation ||
          !credential ||
          credentials.authorization !== credential.authorization ||
          credentials.serviceAssertion !== credential.serviceAssertion ||
          !isDeepStrictEqual(input, { id: captured.ticket.courseId })
        )
          throw new WireError();
        const ticket = captured.ticket,
          scoped: Budget = {
            signal: budget.signal,
            remainingMs: () =>
              Math.min(budget.remainingMs(), ticket.expiresAt - Date.now()),
            assertCurrent() {
              budget.assertCurrent();
              check(ticket.actions[0]);
              check("DISCLOSE");
            },
          };
        try {
          return await learning!.clients.call(
            operation,
            input,
            scoped,
            credentials,
            (value) => {
              check("DISCLOSE");
              if (
                value &&
                typeof value === "object" &&
                "learnerId" in value &&
                value.learnerId !== ticket.learnerId
              )
                throw new WireError();
              return validateResponse?.(value);
            },
          );
        } catch (error) {
          if (error instanceof WireError && error.status === 401)
            throw new WireError();
          throw error;
        }
      },
    },
  });
}
