import "server-only";
import { randomUUID } from "node:crypto";
import {
  LocalBffCustody,
  localCookieNames,
  readLocalCookie,
} from "./local-custody.ts";
import { requireLocalBffRoles } from "./local-roles.ts";
import { phase3Origin, readBffPhase3Config } from "./phase3-config.ts";
import {
  installPhase3BffBindings,
  type Phase3BffBindings,
} from "./phase3-composition.ts";
import type {
  LocalBrowserContext,
  LocalHostOptions,
  LocalSelected,
} from "./local-host-contract.ts";
import type { Binding, Dependencies, Grant } from "./ports.ts";
import type {
  AccountAction,
  AccountInput,
  BrowserAccountPorts,
} from "./account-http.ts";
import { sameBinding } from "./orchestrator.ts";
import {createDashboardRecords} from '../upstreams/dashboard-records.ts';
import {DashboardError} from '../../lib/dashboard-records.ts';
import {createAccountViews} from '../upstreams/account-views.ts';
import {AccountViewError} from '../../lib/account-views.ts';
import { coordinateLearningInvocations, learningTicketSnapshot } from "./learning-invocation.ts";
import {
  bindLearningReadBusiness,
  createLearningReadBinding,
  type LearningReadEvidence,
} from "../upstreams/learning-read-business.ts";

const denied = async (): Promise<never> => {
  throw Error("Independent recovery binding unavailable");
};
const csrf = (request: Request) => request.headers.get("x-csrf-token") ?? "";
const cookie = (request: Request, name: string) => {
  const value = readLocalCookie(request, name);
  if (!value) throw Error("Cookie unavailable");
  return value;
};
const contextOf = (selected: LocalSelected): LocalBrowserContext =>
  Object.freeze({
    contextId: selected.authenticatedContextId,
    epoch: selected.authenticatedEpoch,
    parentOperationId: selected.operationId,
  });
type Envelope = ReturnType<LocalHostOptions["proofs"]["issue"]>;

// Explicit dependency injection from the reviewed local server host. No startup
// DDL, grant provisioning, environment-derived signing key, or owner fallback.
export async function createLocalAcceptingBffHost(options: LocalHostOptions) {
  if (process.env.NODE_ENV !== "development" || !readBffPhase3Config().enabled)
    throw Error("Local host opt-in required");
  const o = Object.freeze({ ...options });
  for (const name of ["assertion", "requireReceiver", "ingress"] as const)
    if (typeof o[name] !== "function") throw Error("Host bindings incomplete");
  for (const name of [
    "register",
    "verifyEmail",
    "confirmReset",
    "requestReset",
    "login",
    "session",
  ] as const)
    if (typeof o.receivers?.[name] !== "function")
      throw Error("Native receiver missing");
  for (const name of [
    "namespace",
    "reserve",
    "consume",
    "requirePayload",
  ] as const)
    if (typeof o.admission?.[name] !== "function")
      throw Error("Native admission missing");
  if (
    typeof o.proofs?.issue !== "function" ||
    !o.callerIssuer ||
    !o.serviceAudience ||
    ["MARKETPLACE", "marketplace", "ADMIN", "admin"].includes(
      o.serviceAudience,
    ) ||
    !o.chatServiceId ||
    !o.restoreAudience
  )
    throw Error("Registration missing");
  const custody = new LocalBffCustody(o.pool, o);
  const requireRoles = () => requireLocalBffRoles(o.pool, o.role, o.schema);
  await requireRoles();
  await custody.assertReady();
  custody.assertCurrent();
  async function bounded<T>(work: () => Promise<T>): Promise<T> {
    custody.assertCurrent();
    const remaining = custody.deadline() - Date.now();
    if (remaining <= 0) throw Error("Native budget unavailable");
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        Promise.resolve().then(work),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(Error("Native outcome unconfirmed")),
            Math.min(5000, remaining),
          );
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  // Capture method receivers once; no mutable request/envelope slot survives an
  // invocation. Late native work never resumes the abandoned BFF continuation.
  function snapshot<T extends object>(
    target: T,
    names: readonly (keyof T)[],
  ): T {
    return Object.freeze(
      Object.fromEntries(
        names.map((key) => {
          const value: unknown = Reflect.get(target, key);
          if (typeof value !== "function") throw Error("Native method missing");
          const method = value.bind(target) as (
            ...args: unknown[]
          ) => Promise<unknown>;
          return [key, (...args: unknown[]) => bounded(() => method(...args))];
        }),
      ),
    ) as T;
  }
  const receivers = snapshot(o.receivers, [
    "register",
    "verifyEmail",
    "confirmReset",
    "requestReset",
    "login",
    "session",
  ]);
  const admission = snapshot(o.admission, [
    "namespace",
    "reserve",
    "consume",
    "requirePayload",
  ]);
  const nativeSession = o.receivers.session.bind(o.receivers);
  async function nativeCurrent(selected: LocalSelected, dashboardSession = false) {
    custody.assertCurrent();
    await o.requireReceiver("SESSION");
    const assertion = await bounded(o.assertion);
    const current = await bounded(async () => {
      try { return await nativeSession(assertion, selected.accessToken); }
      catch (error) {
        // Negative-only local propagation of authoritative native revocation.
        // Service-proof/unclassified failures do not claim user-session invalidity.
        try {
          const fault=error as {getStatus?:()=>number;getResponse?:()=>unknown};
          if(error instanceof Error && fault.getStatus?.()===401) {
            const body=fault.getResponse?.();
            if(body && typeof body==='object' && !Array.isArray(body) && Object.hasOwn(body,'code') && (body as {code:unknown}).code==='SESSION_INVALID') custody.fenceLearningSession(selected);
          }
        } catch { /* Missing/untrusted metadata still denies the current read. */ }
        // Only this trusted native receiver may classify a dashboard session
        // rejection. Assertion, custody and policy failures are outside the catch.
        if (dashboardSession) {
          let invalid = false;
          try {
            const fault = error as Error & {getStatus?:()=>number;getResponse?:()=>unknown};
            if (error instanceof Error && typeof fault.getStatus === 'function' && typeof fault.getResponse === 'function' && fault.getStatus() === 401) {
              const body = fault.getResponse();
              invalid = !!body && typeof body === 'object' && !Array.isArray(body) && Object.hasOwn(body, 'code') && (body as {code:unknown}).code === 'SESSION_INVALID';
            }
          } catch { /* Unreadable native error metadata is unavailable. */ }
          if (invalid) throw new DashboardError(401);
          throw Error('Native session unavailable');
        }
        throw error;
      }
    });
    custody.assertCurrent();
    if (
      current.status !== "ACTIVE" ||
      current.audience !== "marketplace" ||
      current.sessionId !== selected.sessionId ||
      typeof current.accountId !== "string" ||
      !current.accountId ||
      !(current.sessionExpiresAt instanceof Date) ||
      !Number.isSafeInteger(current.sessionExpiresAt.getTime()) ||
      current.sessionExpiresAt.getTime() <= Date.now()
    )
      throw Error("Session unavailable");
    return current;
  }
  async function current(request: Request, confirmed = true, dashboardSession = false) {
    const selector = cookie(request, localCookieNames.session),
      first = await custody.selected(selector, confirmed);
    const native = await nativeCurrent(first, dashboardSession),
      last = await custody.selected(selector, confirmed);
    if (
      !sameBinding(first.binding, last.binding) ||
      first.accessToken !== last.accessToken ||
      first.authenticatedContextId !== last.authenticatedContextId
    )
      throw Error("Session changed");
    return { selected: last, native };
  }
  async function browserContext(
    request: Request,
  ): Promise<LocalBrowserContext> {
    if (readLocalCookie(request, localCookieNames.session))
      return contextOf((await current(request)).selected);
    if (readLocalCookie(request, localCookieNames.recovery))
      throw Error("Original recovery retained");
    const context = await custody.preauth(
      cookie(request, localCookieNames.preauth),
    );
    if (await custody.quarantine(context))
      throw Error("Original operation retained");
    return context;
  }
  const learning = o.learning
    ? createLearningReadBinding({...o.learning,authority:coordinateLearningInvocations(custody,o.learning.authority)}, o.callerIssuer, o.serviceAudience)
    : undefined;
  const bindings: Phase3BffBindings = {
    accountViewsRead: o.accountViews?createAccountViews(o.accountViews,async(request,budget)=>{
      budget.assertCurrent();if(!readLocalCookie(request,localCookieNames.session))throw new AccountViewError(401);
      let value:Awaited<ReturnType<typeof current>>;
      try{value=await current(request,true,true);}catch(error){if(error instanceof DashboardError&&error.status===401)throw new AccountViewError(401);throw error;}
      budget.assertCurrent();return {accountId:value.native.accountId,selected:value.selected,sessionExpiresAt:Math.min(value.selected.sessionExpiresAt,value.native.sessionExpiresAt.getTime())};
    },phase3Origin):undefined,
    dashboardRead: o.dashboardRecords?createDashboardRecords(o.dashboardRecords,async(request,budget)=>{
      budget.assertCurrent();if(!readLocalCookie(request,localCookieNames.session))throw new DashboardError(401);
      const value=await current(request,true,true);budget.assertCurrent();return {accountId:value.native.accountId,selected:value.selected,sessionExpiresAt:Math.min(value.selected.sessionExpiresAt,value.native.sessionExpiresAt.getTime())};
    },phase3Origin):undefined,
    preauthPool: o.pool,
    preauthOptions: {
      profile: "REVIEWED_NON_PRODUCTION",
      origin: phase3Origin,
      restoreEpoch: o.restore.epoch,
      assertCurrent(epoch) {
        if (epoch !== o.restore.epoch) throw Error("Restore epoch denied");
        custody.assertCurrent();
      },
    },
    assertCurrent: custody.assertCurrent,
    requireRoles,
    proofs: o.proofs,
    requireReceiver: async (action) => {
      if (
        ![
          "REGISTER",
          "VERIFY_EMAIL",
          "REQUEST_PASSWORD_RESET",
          "CONFIRM_PASSWORD_RESET",
        ].includes(action)
      )
        throw Error("Receiver denied");
      await o.requireReceiver(action as AccountAction);
      custody.assertCurrent();
    },
    async classify(request) {
      if (readLocalCookie(request, localCookieNames.session)) {
        try {
          await current(request);
          return "AUTHENTICATED";
        } catch {
          return "QUARANTINED";
        }
      }
      if (readLocalCookie(request, localCookieNames.recovery))
        return "QUARANTINED";
      const selector = readLocalCookie(request, localCookieNames.preauth);
      if (!selector) return "PREAUTH";
      const context = await custody.preauth(selector, true);
      return (await custody.pending(context.contextId))
        ? "QUARANTINED"
        : "PREAUTH";
    },
    async authenticatedContext(request) {
      const context = contextOf((await current(request)).selected);
      return Response.json(
        { csrfToken: await custody.csrf(context) },
        { headers: { "Cache-Control": "no-store" } },
      );
    },
    async accounts(request, proofs): Promise<BrowserAccountPorts> {
      let invocation:
        | Readonly<{
            action: AccountAction;
            input: AccountInput;
            envelope: Envelope;
            id: string;
          }>
        | undefined;
      return {
        async admit(req, action) {
          if (req !== request) throw Error("Invocation mismatch");
          await o.requireReceiver(action);
          const context = await browserContext(req);
          return {
            assertCurrent: custody.assertCurrent,
            async requireCsrf(req) {
              await custody.requireCsrf(context, csrf(req));
            },
            async begin(input) {
              if (invocation) throw Error("Original invocation retained");
              const binding = custody.newBinding(context),
                deadline = await custody.reserve(context, action, binding);
              try {
                const envelope = proofs.issue(binding, action, input, deadline);
                await custody.commitment(
                  binding.operationId,
                  envelope.proof.payloadCommitment.digest,
                  deadline,
                );
                invocation = Object.freeze({
                  action,
                  input,
                  envelope,
                  id: binding.operationId,
                });
              } catch (error) {
                await custody.markUncertain(binding.operationId);
                throw error;
              }
              return {
                assertCurrent: custody.assertCurrent,
                confirmed: () => custody.finish(binding.operationId),
                uncertain: () => custody.markUncertain(binding.operationId),
              };
            },
          };
        },
        async execute(action, input, signal) {
          const call = invocation;
          if (!call || call.action !== action || call.input !== input)
            throw Error("Original payload required");
          signal.throwIfAborted();
          custody.assertCurrent();
          await o.requireReceiver(action);
          const assertion = await bounded(o.assertion);
          signal.throwIfAborted();
          if (action === "REGISTER") {
            const r = await receivers.register(assertion, call.envelope, {
              email: input.email,
              password: input.password,
            });
            if (r.status !== "PENDING_VERIFICATION")
              throw Error("Receiver result invalid");
            return { status: "REGISTERED" };
          }
          if (action === "VERIFY_EMAIL") {
            const r = await receivers.verifyEmail(assertion, call.envelope, {
              token: input.token,
            });
            if (r.status !== "VERIFIED") throw Error("Receiver result invalid");
            return { status: "VERIFIED" };
          }
          if (action === "REQUEST_PASSWORD_RESET") {
            const ingress = await bounded(() => o.ingress(request));
            signal.throwIfAborted();
            const r = await receivers.requestReset(
              assertion,
              call.envelope,
              { email: input.email },
              ingress,
              signal,
            );
            if (
              !["RESET_REQUEST_ACCEPTED", "IP_RATE_LIMITED"].includes(r.status)
            )
              throw Error("Receiver result invalid");
            return r;
          }
          try {
            const r = await receivers.confirmReset(assertion, call.envelope, {
              token: input.token,
              newPassword: input.newPassword,
            });
            if (
              r.status !== "PASSWORD_RESET_COMPLETE" ||
              !(r.resetAt instanceof Date)
            )
              throw Error("Receiver result invalid");
            return { status: "PASSWORD_RESET" };
          } catch (error) {
            const e = error as {
              getStatus?: () => number;
              getResponse?: () => unknown;
            };
            const body = e.getResponse?.();
            if (
              e.getStatus?.() === 400 &&
              body &&
              typeof body === "object" &&
              "code" in body &&
              body.code === "INVALID_RESET_TOKEN"
            )
              return { status: "INVALID_RESET_TOKEN" };
            throw error;
          }
        },
      };
    },
    async auth(request, proofs) {
      let context: LocalBrowserContext | undefined,
        verification: Envelope | undefined,
        deadline = 0,
        reservedId: string | undefined;
      const dependencies: Dependencies = {
        ...(o.profileFacts?{profileFacts:o.profileFacts}:{}),
        now: Date.now,
        newAttemptComponent: randomUUID,
        callerIssuer: o.callerIssuer,
        serviceAudience: o.serviceAudience,
        authority: {
          async authorize(req, action): Promise<Grant> {
            if (req !== request || action === "HISTORY") return denied();
            if (action === "LOGIN") {
              await o.requireReceiver("LOGIN");
              context = await browserContext(req);
              if (context.parentOperationId)
                throw Error("Already authenticated");
              return {
                kind: "ANONYMOUS",
                binding: custody.newBinding(context),
              };
            }
            const selected = (await current(req)).selected;
            context = contextOf(selected);
            return {
              kind: "AUTHENTICATED",
              binding: selected.binding,
              authenticatedContextId: selected.authenticatedContextId,
            };
          },
          async requireCsrf(req) {
            if (!context) throw Error("Context unavailable");
            await custody.requireCsrf(context, csrf(req));
          },
          async requirePayloadBinding(grant, payload) {
            if (!context || reservedId)
              throw Error("Original invocation required");
            // Payload admission spends replay state. Reserve original durable work
            // BEFORE it, not merely before namespace/reservation/consumption.
            deadline = await custody.reserve(context, "LOGIN", grant.binding);
            reservedId = grant.binding.operationId;
            const envelope = proofs.issue(
              grant.binding,
              "LOGIN",
              payload,
              deadline,
            );
            await custody.commitment(
              reservedId,
              envelope.proof.payloadCommitment.digest,
              deadline,
            );
            await admission.requirePayload(grant.binding, envelope, payload);
            custody.assertCurrent();
          },
          async requireVerificationBinding(binding, payload) {
            verification = proofs.issue(
              binding,
              "LOGIN",
              payload,
              deadline,
              "VERIFICATION",
            );
          },
          requireHistoricalDisclosure: denied,
          requireRecovery: denied,
          admissionRecovery: denied,
        },
        store: {
          async reserve(binding) {
            if (!context || reservedId !== binding.operationId)
              throw Error("Original reservation unavailable");
            return "RESERVED";
          },
          async prepareAdmission(binding) {
            await custody.prepare(binding);
            return "COMMITTED";
          },
          async associateAttempt(binding) {
            await custody.associate(binding);
            return "COMMITTED";
          },
          async activate(binding, access) {
            await custody.activate(binding, access);
            return "COMMITTED";
          },
          async select(grant) {
            if (grant.kind !== "AUTHENTICATED") return null;
            const selected = await custody.selected(
              cookie(request, localCookieNames.session),
            );
            if (
              !sameBinding(selected.binding, grant.binding) ||
              selected.authenticatedContextId !== grant.authenticatedContextId
            )
              return null;
            return custody.asSelection(selected);
          },
          async disable(grant) {
            if (grant.kind !== "AUTHENTICATED")
              throw Error("Selection unavailable");
            await custody.disable(grant.binding);
            return "COMMITTED";
          },
          // No independent cancellation worker is provisioned by this login host.
          // Durable DISABLED original remains pending; never claim Auth revocation.
          async claim() {
            return null;
          },
          async isCurrentClaim() {
            return false;
          },
          async isDisabledForRecovery() {
            return false;
          },
          async complete() {
            return false;
          },
        },
        auth: {
          namespace: (binding) => admission.namespace(binding),
          async reserveAdmission(binding) {
            const r = await admission.reserve(binding);
            return { binding, authorization: r.authorization };
          },
          async consumeAdmission(binding, authorization) {
            const r = await admission.consume(binding, authorization);
            const admitted = Object.freeze({
              ...binding,
              admission: Object.freeze({
                ...binding.admission,
                attemptId: r.attemptId,
              }),
            });
            return r.status === "ADMITTED"
              ? {
                  status: "ADMITTED",
                  binding: admitted,
                  verificationClaim: r.verificationClaim,
                }
              : { status: "EXISTING", binding: admitted };
          },
          async login(binding, verificationClaim, credentials) {
            if (!verification) throw Error("Verification proof unavailable");
            const envelope = verification;
            verification = undefined;
            let r;
            try {
              r = await receivers.login(
                await bounded(o.assertion),
                envelope,
                {
                  callerIssuer: binding.callerIssuer,
                  audience: "MARKETPLACE",
                  contextBinding: binding.contextBinding,
                  namespaceId: binding.admission.namespaceId,
                  attemptComponent: binding.admission.attemptComponent,
                  attemptId: binding.admission.attemptId,
                  verificationClaim,
                },
                credentials,
              );
            } catch (error) {
              const e = error as {
                getStatus?: () => number;
                getResponse?: () => unknown;
              };
              const body = e.getResponse?.();
              if (
                e.getStatus?.() === 401 &&
                body &&
                typeof body === "object" &&
                "code" in body &&
                body.code === "INVALID_CREDENTIALS"
              )
                return "INVALID_CREDENTIALS";
              throw error;
            }
            return {
              binding,
              audience: r.audience,
              sessionId: r.sessionId,
              accessToken: r.accessToken,
              accessExpiresAt: r.accessExpiresAt.getTime(),
              sessionExpiresAt: r.sessionExpiresAt.getTime(),
            };
          },
          async current(binding, accessToken) {
            const selected = await custody.active(binding);
            if (selected.accessToken !== accessToken)
              throw Error("Credential mismatch");
            const r = await nativeCurrent(selected);
            return {
              status: "ACTIVE",
              audience: r.audience,
              sessionId: r.sessionId,
              accountId: r.accountId,
            };
          },
          lookup: denied,
          cancel: denied,
          cancelAdmission: denied,
        },
      };
      return {
        dependencies,
        delivery: {
          async prepare(binding: Binding) {
            await nativeCurrent(await custody.active(binding));
            return custody.receipt(binding);
          },
          async confirm(req: Request) {
            const selector = cookie(req, localCookieNames.session),
              recovery = cookie(req, localCookieNames.recovery);
            await current(req, false);
            await custody.confirm(selector, recovery);
          },
        },
      };
    },
    business: o.business
      ? async () =>
          bindLearningReadBusiness(
            await o.business!(),
            learning,
            async (request, budget) => {
              budget.assertCurrent();
              const value = await current(request);
              budget.assertCurrent();
              return {
                selected: value.selected,
                learnerId: value.native.accountId,
                sessionExpiresAt: Math.min(
                  value.selected.sessionExpiresAt,
                  value.native.sessionExpiresAt.getTime(),
                ),
              };
            },
          )
      : undefined,
  };
  return Object.freeze({
    bindings: Object.freeze(bindings),
    custody,
    // Trusted receiving-host port only. It is not mounted, serialized to the
    // browser, or a substitute for Member 4's verified admission/replay check.
    learning: Object.freeze({
      async readCustody(evidence:LearningReadEvidence, signal:AbortSignal) {
        evidence=Object.freeze({ticket:learningTicketSnapshot(evidence.ticket),delegationId:evidence.delegationId,delegationVersion:evidence.delegationVersion});
        const check=()=>{
          signal.throwIfAborted();
          custody.assertLearningCurrent(evidence.ticket);
          if(!learning) throw Error("Learning authority unavailable");
          const local=(work:()=>void)=>{
            const result:unknown=work();
            if(result!==undefined) {
              if(typeof (result as {then?:unknown})?.then==='function') void Promise.resolve(result).catch(()=>{});
              throw Error("Learning local authority unavailable");
            }
          };
          local(()=>learning.assertCurrent());
          for(const action of evidence.ticket.actions) {
            local(()=>learning.requireCurrent(evidence,action));
          }
        };
        check();
        const retained=await custody.learningInvocation(evidence.ticket);
        check();
        if(!retained || retained.delegationId!==evidence.delegationId || retained.delegationVersion!==evidence.delegationVersion) throw Error("Learning association unavailable");
        const selected=await custody.learningSelected(retained.ticket);
        check();
        const native=await nativeCurrent(selected);
        check();
        if(native.accountId!==retained.ticket.learnerId || native.sessionExpiresAt.getTime()<retained.ticket.expiresAt) throw Error("Learning account changed");
        const last=await custody.learningSelected(retained.ticket);
        if(last.accessToken!==selected.accessToken) throw Error("Learning custody changed");
        const sessionExpiresAt=Math.min(last.sessionExpiresAt,native.sessionExpiresAt.getTime());
        if(last.accessExpiresAt!==retained.ticket.accessExpiresAt || sessionExpiresAt!==retained.ticket.sessionExpiresAt) throw Error("Learning session bounds changed");
        check();
        return Object.freeze({binding:last.binding, authenticatedContextId:last.authenticatedContextId, authenticatedEpoch:last.authenticatedEpoch,learnerId:native.accountId,sessionId:last.sessionId,state:"ENABLED" as const,accessToken:last.accessToken,accessExpiresAt:last.accessExpiresAt,sessionExpiresAt});
      },
    }),
    chat: Object.freeze({
      async resolveCookie(selector: string, signal: AbortSignal) {
        signal.throwIfAborted();
        const selected = await custody.selected(selector),
          native = await nativeCurrent(selected);
        const last = await custody.selected(selector);
        signal.throwIfAborted();
        if (!sameBinding(selected.binding, last.binding))
          throw Error("Session changed");
        return {
          accountId: native.accountId,
          serviceId: o.chatServiceId,
          sessionId: selected.sessionId,
          expiresAt: Math.min(
            selected.accessExpiresAt,
            selected.sessionExpiresAt,
            native.sessionExpiresAt.getTime(),
          ),
          bindingId: selected.authenticatedContextId,
        };
      },
      async current(
        session: Readonly<{
          accountId: string;
          serviceId: string;
          sessionId: string;
          bindingId?: string;
        }>,
        signal: AbortSignal,
      ) {
        signal.throwIfAborted();
        if (!session.bindingId || session.serviceId !== o.chatServiceId)
          throw Error("Chat binding unavailable");
        const selected = await custody.authenticated(session.bindingId),
          native = await nativeCurrent(selected);
        await custody.authenticated(session.bindingId);
        signal.throwIfAborted();
        if (
          native.accountId !== session.accountId ||
          selected.sessionId !== session.sessionId
        )
          throw Error("Chat identity mismatch");
        return {
          ...session,
          expiresAt: Math.min(
            selected.accessExpiresAt,
            selected.sessionExpiresAt,
            native.sessionExpiresAt.getTime(),
          ),
        };
      },
    }),
  });
}

export async function installLocalAcceptingBffHost(options?: LocalHostOptions) {
  const config = readBffPhase3Config();
  if (!config.enabled) return undefined;
  if (process.env.NODE_ENV !== "development" || !options)
    throw Error("Reviewed local host bindings required");
  const host = await createLocalAcceptingBffHost(options);
  installPhase3BffBindings(host.bindings);
  return host;
}
