"use client";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { usePathname } from "next/navigation";
import {
  createAdminSessionController,
  adminSessionMessages,
} from "../lib/admin-session";
type Controller = ReturnType<typeof createAdminSessionController>;
const Context = createContext<Controller | null>(null);
export function AdminSessionProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [controller] = useState(createAdminSessionController),
    pathname = usePathname();
  useEffect(() => {
    let mounted = true;
    queueMicrotask(() => {
      if (mounted) void controller.refresh();
    });
    const check = () => {
      void controller.refresh();
    };
    const visible = () => {
      if (document.visibilityState === "visible") check();
      else controller.invalidate();
    };
    window.addEventListener("pageshow", check);
    window.addEventListener("storage", check);
    document.addEventListener("visibilitychange", visible);
    return () => {
      mounted = false;
      controller.stop();
      window.removeEventListener("pageshow", check);
      window.removeEventListener("storage", check);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [controller, pathname]);
  return <Context.Provider value={controller}>{children}</Context.Provider>;
}
export function useAdminSession() {
  const controller = useContext(Context);
  if (!controller) throw Error("Admin session provider required");
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.snapshot,
    () => "loading" as const,
  );
  return { state, refresh: controller.refresh };
}
export function AdminSessionPanel() {
  const { state, refresh } = useAdminSession();
  return (
    <section
      className="notice stack"
      aria-label="Admin session"
      aria-busy={state === "loading"}
    >
      <h2>Admin session status</h2>
      <p role="status">{adminSessionMessages[state]}</p>
      <button
        className="button secondary"
        onClick={() => void refresh()}
        disabled={state === "loading"}
      >
        Check Admin session
      </button>
      <p>
        Current contracts do not expose a verified Admin role or MFA record. A
        bare AUTHENTICATED response never unlocks access.
      </p>
    </section>
  );
}
export function AdminAuthControls() {
  return (
    <section className="card stack" aria-label="Admin authentication">
      <h2>Admin sign-in unavailable</h2>
      <p>
        No reviewed Admin login/logout receiver, separate session-cookie custody
        or MFA browser protocol is mounted. No credentials are collected.
        Marketplace authentication is not reused.
      </p>
      <button className="button" disabled>
        Admin login unavailable
      </button>
      <button className="button secondary" disabled>
        Admin logout unavailable
      </button>
      <p>
        Logout cannot be claimed without an authoritative Admin completion
        result. Closing this page does not revoke a session.
      </p>
    </section>
  );
}
