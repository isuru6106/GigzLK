import "server-only";
import {
  strictJson,
  WireError,
} from "../../../../packages/bff/service-contracts.ts";
export type AccountAction =
  | "REGISTER"
  | "VERIFY_EMAIL"
  | "REQUEST_PASSWORD_RESET"
  | "CONFIRM_PASSWORD_RESET";
export class InvalidResetTokenError extends WireError {
  constructor() {
    super(400);
  }
}
export type AccountInput = Readonly<Record<string, string>>;
export type AccountIntent = Readonly<{
  // For reset requests this settles only durable account-independent admission,
  // never worker reservation, issuance, delivery or reconciliation.
  confirmed(): Promise<void>;
  uncertain(): Promise<void>;
  assertCurrent(): void;
}>;
export interface BrowserAccountPorts {
  // Same immutable browser context, CSRF and action/payload authority; no bearer
  // or caller-supplied account ID is accepted as custody. Default runtime denies.
  admit(
    request: Request,
    action: AccountAction,
  ): Promise<
    Readonly<{
      assertCurrent(): void;
      requireCsrf(request: Request): Promise<void>;
      begin(input: AccountInput): Promise<AccountIntent>;
    }>
  >;
  // Native Auth adapters own delivery, enumeration protection and original-operation
  // reconciliation. Do not retry issue/delivery/password work on uncertain outcomes.
  execute(
    action: AccountAction,
    input: AccountInput,
    signal: AbortSignal,
  ): Promise<
    Readonly<{
      status:
        | "REGISTERED"
        | "VERIFIED"
        | "RESET_REQUEST_ACCEPTED"
        | "PASSWORD_RESET"
        | "INVALID_RESET_TOKEN"
        | "IP_RATE_LIMITED";
    }>
  >;
}
const json = (status: number, code: string) =>
  Response.json(
    { code },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
function local(run: () => void) {
  const r: unknown = run();
  if (r !== undefined) {
    if (typeof (r as { then?: unknown })?.then === "function")
      void Promise.resolve(r).catch(() => {});
    throw new WireError();
  }
}
export function accountInput(
  action: AccountAction,
  value: unknown,
): AccountInput {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new WireError(400);
  const v = value as Record<string, unknown>;
  const keys =
    action === "REGISTER"
      ? ["email", "password"]
      : action === "VERIFY_EMAIL"
        ? ["token"]
        : action === "REQUEST_PASSWORD_RESET"
          ? ["email"]
          : ["token", "newPassword"];
  if (
    Object.keys(v).sort().join() !== keys.sort().join() ||
    Object.entries(v).some(
      ([key, x]) =>
        typeof x !== "string" ||
        ((action !== "CONFIRM_PASSWORD_RESET" || key !== "token") &&
          (x.includes("\0") || !x.isWellFormed())),
    )
  )
    throw new WireError(400);
  if (
    "email" in v &&
    (typeof v.email !== "string" ||
      v.email.length > 254 ||
      /[^\x00-\x7f]/.test(v.email) ||
      !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.email.trim()))
  )
    throw new WireError(400);
  if (
    action === "REGISTER" &&
    (String(v.password).length < 15 || String(v.password).length > 128)
  )
    throw new WireError(400);
  if (action === "VERIFY_EMAIL" && !/^[a-f0-9]{64}$/.test(String(v.token)))
    throw new WireError(400);
  if (action === "CONFIRM_PASSWORD_RESET") {
    const token = String(v.token),
      password = String(v.newPassword),
      bytes = Buffer.from(token.slice(5), "base64url");
    if (
      password.length > 256 ||
      [...password].length < 15 ||
      [...password].length > 128
    )
      throw new WireError(400);
    if (
      !/^gpr1\.[A-Za-z0-9_-]{43}$/.test(token) ||
      bytes.length !== 32 ||
      bytes.toString("base64url") !== token.slice(5)
    )
      throw new InvalidResetTokenError();
  }
  return Object.freeze(
    Object.fromEntries(
      Object.entries(v).map(([k, val]) => [
        k,
        k === "email" ? String(val).trim() : String(val),
      ]),
    ),
  );
}
export function createBrowserAccountHandler(
  origin?: string,
  ports?: BrowserAccountPorts,
) {
  let validOrigin = false;
  try {
    const u = new URL(origin ?? "");
    validOrigin =
      u.origin === origin &&
      (u.protocol === "https:" ||
        (u.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)));
  } catch {
    /* Unconfigured/invalid origins deny. */
  }
  const admit = ports?.admit.bind(ports),
    execute = ports?.execute.bind(ports);
  return async (request: Request, action: AccountAction) => {
    if (request.method !== "POST") return json(405, "METHOD_NOT_ALLOWED");
    if (!validOrigin || !admit || !execute)
      return json(503, "AUTH_UNAVAILABLE");
    if (
      request.headers.get("origin") !== origin ||
      !["same-origin", null].includes(request.headers.get("sec-fetch-site"))
    )
      return json(403, "ORIGIN_DENIED");
    let intent: AccountIntent | undefined,
      confirmed = false;
    const deadline = performance.now() + 5000;
    const controller = new AbortController(),
      timer = setTimeout(() => controller.abort(), 5000),
      signal = controller.signal;
    const checkBudget = () => {
      signal.throwIfAborted();
      if (performance.now() >= deadline) throw new WireError();
    };
    const bounded = <T>(work: Promise<T>) =>
      new Promise<T>((resolve, reject) => {
        const abort = () => reject(new WireError());
        if (signal.aborted) {
          void work.catch(() => {});
          abort();
          return;
        }
        signal.addEventListener("abort", abort, { once: true });
        work.then(
          (value) => {
            signal.removeEventListener("abort", abort);
            resolve(value);
          },
          (error) => {
            signal.removeEventListener("abort", abort);
            reject(error);
          },
        );
      });
    try {
      const admitted = await bounded(admit(request, action));
      const grant = Object.freeze({
        assertCurrent: admitted.assertCurrent.bind(admitted),
        requireCsrf: admitted.requireCsrf.bind(admitted),
        begin: admitted.begin.bind(admitted),
      });
      local(grant.assertCurrent.bind(grant));
      await bounded(grant.requireCsrf(request));
      local(grant.assertCurrent.bind(grant));
      if (
        !/^application\/json(?:;\s*charset=utf-8)?$/i.test(
          request.headers.get("content-type") ?? "",
        ) ||
        !request.body
      )
        throw new WireError(400);
      const reader = request.body.getReader(),
        chunks: Uint8Array[] = [];
      let size = 0;
      const abort = () => {
        void reader.cancel().catch(() => {});
      };
      signal.addEventListener("abort", abort, { once: true });
      try {
        for (;;) {
          checkBudget();
          const r = await reader.read();
          if (r.done) break;
          size += r.value.length;
          if (size > 4096) throw new WireError(400);
          chunks.push(r.value);
        }
      } finally {
        signal.removeEventListener("abort", abort);
        void reader.cancel().catch(() => {});
        reader.releaseLock();
      }
      let input: AccountInput;
      try {
        input = accountInput(
          action,
          strictJson(
            new TextDecoder("utf-8", { fatal: true }).decode(
              Buffer.concat(chunks),
            ),
          ),
        );
      } catch (error) {
        if (error instanceof InvalidResetTokenError) throw error;
        throw new WireError(400);
      }
      checkBudget();
      local(grant.assertCurrent.bind(grant));
      const entering = grant.begin(input);
      let entered: AccountIntent;
      try {
        entered = await bounded(entering);
      } catch (error) {
        // A late intent commit remains original unresolved work, not permission
        // to dispatch or create another operation after the browser timeout.
        void entering
          .then(
            (late) => late.uncertain(),
            () => {},
          )
          .catch(() => {});
        throw error;
      }
      intent = Object.freeze({
        assertCurrent: entered.assertCurrent.bind(entered),
        confirmed: entered.confirmed.bind(entered),
        uncertain: entered.uncertain.bind(entered),
      });
      checkBudget();
      local(intent.assertCurrent.bind(intent));
      const result = await bounded(execute(action, input, signal));
      checkBudget();
      local(intent.assertCurrent.bind(intent));
      if (
        (action === "CONFIRM_PASSWORD_RESET" &&
          result.status === "INVALID_RESET_TOKEN") ||
        (action === "REQUEST_PASSWORD_RESET" &&
          result.status === "IP_RATE_LIMITED")
      ) {
        await bounded(intent.confirmed());
        confirmed = true;
        checkBudget();
        local(grant.assertCurrent.bind(grant));
        return json(
          result.status === "INVALID_RESET_TOKEN" ? 400 : 429,
          result.status === "INVALID_RESET_TOKEN"
            ? "INVALID_RESET_TOKEN"
            : "RATE_LIMITED",
        );
      }
      const expected = {
        REGISTER: "REGISTERED",
        VERIFY_EMAIL: "VERIFIED",
        REQUEST_PASSWORD_RESET: "RESET_REQUEST_ACCEPTED",
        CONFIRM_PASSWORD_RESET: "PASSWORD_RESET_COMPLETE",
      }[action];
      if (
        result.status !==
        (action === "CONFIRM_PASSWORD_RESET" ? "PASSWORD_RESET" : expected)
      )
        throw new WireError();
      await bounded(intent.confirmed());
      confirmed = true;
      checkBudget();
      local(grant.assertCurrent.bind(grant));
      return json(
        action === "REGISTER"
          ? 201
          : action === "REQUEST_PASSWORD_RESET"
            ? 202
            : 200,
        expected,
      );
    } catch (e) {
      if (e instanceof InvalidResetTokenError && !intent)
        return json(400, "INVALID_RESET_TOKEN");
      if (action === "CONFIRM_PASSWORD_RESET" && intent)
        return Response.json(
          { code: "PASSWORD_RESET_UNCONFIRMED", recovery: "PENDING" },
          {
            status: 503,
            headers: {
              "Cache-Control": "no-store",
              "X-Content-Type-Options": "nosniff",
            },
          },
        );
      const status = !intent && e instanceof WireError ? e.status : 503;
      return json(
        status,
        status === 400
          ? "INVALID_REQUEST"
          : status === 403
            ? "FORBIDDEN"
            : status === 401
              ? "SESSION_INVALID"
              : "AUTH_UNAVAILABLE",
      );
    } finally {
      clearTimeout(timer);
      controller.abort();
      if (intent && !confirmed)
        try {
          await intent.uncertain();
        } catch {
          /* Original intent remains unresolved. */
        }
    }
  };
}
