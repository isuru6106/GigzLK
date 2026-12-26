import {authenticatedSessionFacts} from '../../../packages/bff/marketplace-profile-facts.ts';
// Browser UI coordination only. IDs/flags never grant server custody or permission.
import { strictJson } from "../../../packages/bff/service-contracts.ts";
export const phase3BrowserFence = "gigzlk.phase3.browser.v1";
type Fence = Readonly<{
  version: 1;
  state: "ACTIVE" | "UNCERTAIN";
  owner: string;
}>;
export interface Phase3BrowserOptions {
  fetcher: typeof fetch;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  lock<T>(run: () => Promise<T>): Promise<T>; // Web Locks, exclusive and same-origin.
  owner(): string;
  timeoutMs?: number;
}
export type Phase3BrowserResult = Readonly<{
  kind:
    | "ready"
    | "success"
    | "pending"
    | "unavailable"
    | "invalid"
    | "unauthorized"
    | "forbidden";
  code?: string;
}>;
class FixedDenial extends Error {
  readonly code: string;
  constructor(code: string) {
    super("Account action denied");
    this.code = code;
  }
}
function checkDenial(status: number, body: Record<string, unknown>) {
  const fixed: Record<string, number> = {
    INVALID_CREDENTIALS: 401,
    SESSION_UNAVAILABLE: 401,
    SESSION_INVALID: 401,
    FORBIDDEN: 403,
    ORIGIN_DENIED: 403,
    AUTH_UNAVAILABLE: 503,
  };
  if (
    Object.keys(body).length === 1 &&
    typeof body.code === "string" &&
    Object.hasOwn(fixed, body.code) &&
    fixed[body.code] === status
  )
    throw new FixedDenial(body.code);
}
export function createPhase3Browser(options: Phase3BrowserOptions) {
  const o = Object.freeze({ ...options }),
    timeout = o.timeoutMs ?? 5000,
    fetcher = o.fetcher;
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 10000)
    throw Error("Invalid deadline");
  let owned: string | undefined, prepared: string | undefined;
  const generationKey = phase3BrowserFence + ":generation";
  function read(): Fence | undefined {
    const raw = o.storage.getItem(phase3BrowserFence);
    if (raw === null) return;
    const value = JSON.parse(raw);
    if (
      Object.keys(value).sort().join() !== "owner,state,version" ||
      value.version !== 1 ||
      !["ACTIVE", "UNCERTAIN"].includes(value.state) ||
      typeof value.owner !== "string" ||
      !value.owner
    )
      throw Error("Quarantine");
    return value;
  }
  function write(owner: string, state: Fence["state"]) {
    o.storage.setItem(
      phase3BrowserFence,
      JSON.stringify({ version: 1, state, owner }),
    );
    if (read()?.owner !== owner) throw Error("Quarantine");
  }
  function current(owner: string) {
    const value = read();
    if (value?.owner !== owner || value.state !== "ACTIVE")
      throw Error("Stale response");
  }
  async function request(path: string, init: RequestInit, owner: string) {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const work = (async () => {
        const response = await fetcher(path, {
          ...init,
          credentials: "same-origin",
          redirect: "error",
          cache: "no-store",
          signal: controller.signal,
        });
        if (
          response.redirected ||
          !/^application\/json(?:;|$)/i.test(
            response.headers.get("content-type") ?? "",
          ) ||
          !response.body
        )
          throw Error("Invalid response");
        const reader = response.body.getReader();
        let text = "",
          size = 0;
        const decoder = new TextDecoder("utf-8", { fatal: true });
        const cancel = () => {
          void reader.cancel().catch(() => {});
        };
        controller.signal.addEventListener("abort", cancel, { once: true });
        try {
          for (;;) {
            controller.signal.throwIfAborted();
            const next = await reader.read();
            if (next.done) break;
            size += next.value.byteLength;
            if (size > 4096) throw Error("Oversized response");
            text += decoder.decode(next.value, { stream: true });
          }
          text += decoder.decode();
        } finally {
          controller.signal.removeEventListener("abort", cancel);
          void reader.cancel().catch(() => {});
          reader.releaseLock();
        }
        controller.signal.throwIfAborted();
        current(owner);
        const body = strictJson(text);
        if (!body || typeof body !== "object" || Array.isArray(body))
          throw Error("Invalid response");
        return { response, body: body as Record<string, unknown> };
      })();
      // A fetch/body promise ignoring AbortSignal cannot restore the UI later.
      return await Promise.race([
        work,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(Error("Uncertain"));
          }, timeout);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
      controller.abort();
    }
  }
  async function csrf(
    owner: string,
    mode: "bootstrap" | "confirm" | "reconcile",
  ) {
    const r = await request(
      "/api/v1/client-context",
      { headers: { "x-gigzlk-context-mode": mode } },
      owner,
    );
    if (
      r.response.status !== 200 ||
      Object.keys(r.body).length !== 1 ||
      typeof r.body.csrfToken !== "string" ||
      !/^[A-Za-z0-9_-]{43}$/.test(r.body.csrfToken)
    )
      throw Error("Context unavailable");
    return r.body.csrfToken;
  }
  async function run(
    work: (owner: string) => Promise<Phase3BrowserResult>,
  ): Promise<Phase3BrowserResult> {
    try {
      return await o.lock(async () => {
        if (read()) return { kind: "pending" };
        const owner = o.owner();
        owned = owner;
        write(owner, "ACTIVE");
        try {
          const value = await work(owner);
          current(owner);
          o.storage.removeItem(phase3BrowserFence);
          owned = undefined;
          return value;
        } catch (error) {
          if (read()?.owner === owner) write(owner, "UNCERTAIN");
          return error instanceof FixedDenial
            ? { kind: "pending", code: error.code }
            : { kind: "pending" };
        }
      });
    } catch {
      return { kind: "unavailable" };
    }
  }
  return Object.freeze({
    prepare() {
      return run(async (owner) => {
        await csrf(owner, "bootstrap");
        await csrf(owner, "confirm");
        let generation = o.storage.getItem(generationKey);
        if (!generation) {
          generation = o.owner();
          o.storage.setItem(generationKey, generation);
        }
        prepared = generation;
        return { kind: "ready" };
      });
    },
    logout() {
      return run(async (owner) => {
        // No body, no implicit retry, same durable cross-tab uncertainty fence.
        const token = await csrf(owner, "confirm");
        const result = await request(
          "/api/v1/auth/logout",
          { method: "POST", headers: { "x-csrf-token": token } },
          owner,
        );
        checkDenial(result.response.status, result.body);
        if (
          result.response.status !== 200 ||
          Object.keys(result.body).length !== 1 ||
          result.body.code !== "LOGOUT_COMPLETE"
        )
          throw Error("Logout unconfirmed");
        o.storage.setItem(generationKey, o.owner());
        prepared = undefined;
        return { kind: "success", code: "LOGOUT_COMPLETE" };
      });
    },
    async submit(
      action:
        | "LOGIN"
        | "REGISTER"
        | "VERIFY_EMAIL"
        | "REQUEST_PASSWORD_RESET"
        | "CONFIRM_PASSWORD_RESET",
      input: Readonly<Record<string, string>>,
    ): Promise<Phase3BrowserResult> {
      return run(async (owner) => {
        if (!prepared || o.storage.getItem(generationKey) !== prepared)
          throw Error("Prepared context changed across tabs");
        // Confirm a previously delivered HttpOnly cookie. Never allocate at submit.
        const token = await csrf(owner, "confirm");
        current(owner);
        const paths = {
          LOGIN: "/api/v1/auth/login",
          REGISTER: "/api/v1/auth/register",
          VERIFY_EMAIL: "/api/v1/auth/verify-email",
          REQUEST_PASSWORD_RESET: "/api/v1/auth/password-reset/request",
          CONFIRM_PASSWORD_RESET: "/api/v1/auth/password-reset/confirm",
        } as const;
        const accepted = {
          LOGIN: [202, "SIGN_IN_COOKIE_PENDING"],
          REGISTER: [201, "REGISTERED"],
          VERIFY_EMAIL: [200, "VERIFIED"],
          REQUEST_PASSWORD_RESET: [202, "RESET_REQUEST_ACCEPTED"],
          CONFIRM_PASSWORD_RESET: [200, "PASSWORD_RESET_COMPLETE"],
        } as const;
        const result = await request(
          paths[action],
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-csrf-token": token,
            },
            body: JSON.stringify(input),
          },
          owner,
        );
        checkDenial(result.response.status, result.body);
        if (
          Object.keys(result.body).length !== 1 ||
          result.response.status !== accepted[action][0] ||
          result.body.code !== accepted[action][1]
        )
          throw Error("Original operation pending");
        if (action === "LOGIN") {
          const confirmed = await request("/api/v1/auth/session", {}, owner);
          if (
            confirmed.response.status !== 200 ||
            confirmed.body.code !== "AUTHENTICATED"
          )
            throw Error("Cookie receipt pending");
          const facts=authenticatedSessionFacts(confirmed.body);
          if(facts&&!(confirmed.response.headers.get('cache-control')??'').split(',').some(v=>v.trim().toLowerCase()==='no-store'))throw Error('Cookie receipt pending');
          o.storage.setItem(generationKey, o.owner());
          prepared = undefined;
          return { kind: "success", code: "AUTHENTICATED" };
        }
        o.storage.setItem(generationKey, o.owner());
        prepared = undefined;
        return { kind: "success", code: result.body.code as string };
      });
    },
    // Read-only reconciliation cannot clear unresolved operation ownership. Only
    // reviewed original-result/handoff evidence may release it; not another GET.
    reconcile() {
      return o
        .lock(async () => {
          const fence = read();
          if (!fence) return { kind: "unavailable" } as const;
          if (fence.state !== "UNCERTAIN") return { kind: "pending" } as const;
          write(fence.owner, "ACTIVE");
          try {
            await csrf(fence.owner, "reconcile");
          } catch {
            /* Withhold success. */
          } finally {
            if (read()?.owner === fence.owner) write(fence.owner, "UNCERTAIN");
          }
          return { kind: "pending" } as const;
        })
        .catch(() => ({ kind: "unavailable" }) as const);
    },
    isCurrent() {
      return !owned && !read();
    },
  });
}
export function browserPhase3Client() {
  if (!globalThis.navigator?.locks || !globalThis.isSecureContext)
    throw Error("Secure cross-tab coordinator unavailable");
  return createPhase3Browser({
    fetcher: fetch.bind(globalThis),
    storage: localStorage,
    owner: () => crypto.randomUUID(),
    lock: async (run) =>
      await navigator.locks.request(
        phase3BrowserFence,
        { mode: "exclusive" },
        run,
      ),
  });
}
