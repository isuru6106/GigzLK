import {
  readSession,
  type SessionState,
} from "../../marketplace/lib/session-ui.ts";
export type AdminSessionState =
  Exclude<SessionState, "authenticated" | "pending"> | "role-unverified";
export const adminSessionMessages: Readonly<Record<AdminSessionState, string>> =
  Object.freeze({
    loading: "Checking current Admin session availability…",
    unauthenticated:
      "Admin sign-in required. No privileged records are displayed.",
    expired:
      "Your session has expired or is no longer available (401). Admin panels remain locked.",
    forbidden:
      "Admin access denied (403 FORBIDDEN). A Marketplace session or non-Admin role grants no Admin permission.",
    unavailable:
      "Admin authentication unavailable (AUTH_UNAVAILABLE). Retry this read-only session check; no privileged or cached data is displayed.",
    "role-unverified":
      "Session response received, but Admin role, separate audience and MFA are unverified. All Admin panels remain locked.",
  });
export function adminSessionState(state: SessionState): AdminSessionState {
  return state === "authenticated"
    ? "role-unverified"
    : state === "pending"
      ? "unavailable"
      : state;
}
// No reviewed Admin role/MFA DTO or accepting host. No browser boolean, role
// string, Marketplace code/cookie or local storage can unlock the panels.
export function adminPanelsLocked(state: AdminSessionState): true {
  void state;
  return true;
}
export function createAdminSessionController(
  fetcher: typeof fetch = (...args) => fetch(...args),
) {
  let state: AdminSessionState = "loading",
    generation = 0,
    active: AbortController | undefined;
  const listeners = new Set<() => void>();
  const publish = (next: AdminSessionState) => {
    if (next !== state) {
      state = next;
      for (const listener of listeners) listener();
    }
  };
  const cancel = () => {
    ++generation;
    active?.abort();
    active = undefined;
  };
  return Object.freeze({
    snapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    invalidate() {
      cancel();
      publish("loading");
    },
    stop: cancel,
    async refresh() {
      cancel();
      const version = generation,
        controller = new AbortController();
      active = controller;
      publish("loading");
      const next = await readSession(fetcher, controller.signal);
      if (version === generation && !controller.signal.aborted)
        publish(adminSessionState(next));
    },
  });
}
