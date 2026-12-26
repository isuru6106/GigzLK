import {profileFacts as parseProfileFacts,authenticatedSessionFacts,type MarketplaceProfileFacts} from '../../../packages/bff/marketplace-profile-facts.ts';
import { strictJson } from "../../../packages/bff/service-contracts.ts";
// Browser-safe presentation only. A session confirmation contains no role grant.
export type SessionState =
  | "loading"
  | "authenticated"
  | "unauthenticated"
  | "expired"
  | "forbidden"
  | "unavailable"
  | "pending";
export const sessionMessages: Record<SessionState, string> = {
  loading: "Checking your current session…",
  authenticated:
    "Session confirmed. Dashboard permissions are not yet available.",
  unauthenticated: "You are signed out. Sign in to continue.",
  expired:
    "Your session has expired or is no longer available. Sign in to continue.",
  forbidden:
    "Access denied. This session does not have the required permission.",
  unavailable:
    "Authentication is temporarily unavailable (AUTH_UNAVAILABLE). Retry the session check; protected content is hidden.",
  pending:
    "Original operation recovery pending. Do not replace or resubmit it. Protected content is hidden.",
};
export function accountFailureMessage(code?: string): string {
  const pending =
    " Original operation recovery pending. Do not replace or resubmit.";
  if (code === "INVALID_CREDENTIALS")
    return "Sign-in was denied (INVALID_CREDENTIALS)." + pending;
  if (code === "FORBIDDEN" || code === "ORIGIN_DENIED")
    return (
      "Access denied. Your request does not have the required permission." +
      pending
    );
  if (code === "SESSION_INVALID" || code === "SESSION_UNAVAILABLE")
    return "Your session is no longer available." + pending;
  return "Authentication unavailable or original operation recovery pending (AUTH_UNAVAILABLE). Do not replace or resubmit.";
}
export function sessionResult(status: number, body: unknown): SessionState {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    (Object.keys(body).length !== 1 && Object.keys(body).sort().join() !== "code,profileFacts")
  )
    return "unavailable";
  const code = (body as { code?: unknown }).code;
  if (status === 200 && code === "AUTHENTICATED") {
    try { authenticatedSessionFacts(body);return 'authenticated'; } catch {return 'unavailable';}
  }
  if(Object.keys(body).join()!=='code')return 'unavailable';
  if (
    status === 401 &&
    ["SESSION_UNAVAILABLE", "SESSION_INVALID", "SESSION_EXPIRED"].includes(
      String(code),
    )
  )
    return "expired";
  if (status === 401 && code === "UNAUTHENTICATED") return "unauthenticated";
  if (status === 403 && ["FORBIDDEN", "ORIGIN_DENIED"].includes(String(code)))
    return "forbidden";
  return "unavailable";
}
export async function readSession(
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
  capture?: (facts:MarketplaceProfileFacts|null)=>void,
): Promise<SessionState> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal?.addEventListener("abort", stop, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (signal?.aborted) return "unavailable";
    return await Promise.race([
      (async () => {
        const response = await fetcher("/api/v1/auth/session", {
          credentials: "same-origin",
          cache: "no-store",
          redirect: "error",
          signal: controller.signal,
          headers: { accept: "application/json" },
        });
        if (
          response.redirected ||
          !/^application\/json(?:;|$)/i.test(
            response.headers.get("content-type") ?? "",
          ) ||
          !response.body
        )
          return "unavailable" as const;
        const reader = response.body.getReader();
        let source = "",
          bytes = 0;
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
            bytes += next.value.byteLength;
            if (bytes > 1024) throw Error();
            source += decoder.decode(next.value, { stream: true });
          }
          source += decoder.decode();
        } finally {
          controller.signal.removeEventListener("abort", cancel);
          void reader.cancel().catch(() => {});
          reader.releaseLock();
        }
        controller.signal.throwIfAborted();
        const body=strictJson(source),state=sessionResult(response.status,body);
        if(state==='authenticated' && Object.hasOwn(body as object,'profileFacts')){
          if(!(response.headers.get('cache-control')??'').split(',').some(v=>v.trim().toLowerCase()==='no-store'))return 'unavailable' as const;
          capture?.(parseProfileFacts((body as {profileFacts:unknown}).profileFacts));
        }else capture?.(null);
        return state;
      })(),
      new Promise<SessionState>((resolve) => {
        timer = setTimeout(() => {
          controller.abort();
          resolve("unavailable");
        }, 5000);
      }),
    ]);
  } catch {
    return "unavailable";
  } finally {
    clearTimeout(timer);
    controller.abort();
    signal?.removeEventListener("abort", stop);
  }
}

export function dashboardGate(
  state: SessionState,
  workspace: "worker" | "publisher",
  facts?:MarketplaceProfileFacts|null,
): "hidden" | "role-unverified" | "profile-verified" {
  // Neither path choice nor AUTHENTICATED supplies Worker/Publisher authority.
  if(state==='authenticated'&&facts?.profiles.some(p=>p.kind===workspace.toUpperCase()))return 'profile-verified';
  return state === "authenticated" ? "role-unverified" : "hidden";
}
