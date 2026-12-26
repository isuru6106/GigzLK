"use client";
import type {MarketplaceProfileFacts} from '../../../packages/bff/marketplace-profile-facts.ts';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  readSession,
  sessionMessages,
  type SessionState,
} from "../lib/session-ui";
import { browserPhase3Client, phase3BrowserFence } from "../lib/phase3-browser";

const SessionContext = createContext<{
  state: SessionState;
  profileFacts:MarketplaceProfileFacts|null;
  refresh(): void;
  logout(): Promise<void>;
} | null>(null);
export function SessionProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [state, setState] = useState<SessionState>("loading");
  const [profileFacts,setProfileFacts]=useState<MarketplaceProfileFacts|null>(null);
  const generation = useRef(0),
    active = useRef<AbortController | undefined>(undefined),
    signingOut = useRef(false);
  const cancel = useCallback(() => {
    ++generation.current;
    active.current?.abort();
  }, []);
  const refresh = useCallback(() => {
    active.current?.abort();
    setProfileFacts(null);
    const version = ++generation.current;
    if (signingOut.current) return;
    // No persisted authenticated state, including after BFCache or cross-tab changes.
    setState("loading");
    const controller = new AbortController();
    active.current = controller;
    try {
      if (localStorage.getItem(phase3BrowserFence)) {
        setState("pending");
        return;
      }
    } catch {
      setState("unavailable");
      return;
    }
    let captured:MarketplaceProfileFacts|null=null;
    void readSession(fetch.bind(globalThis), controller.signal,facts=>{captured=facts;}).then((next) => {
      if (generation.current === version && !controller.signal.aborted){
        setState(next);setProfileFacts(next==='authenticated'?captured:null);
      }
    });
  }, []);
  const logout = useCallback(async () => {
    if (signingOut.current) return;
    signingOut.current = true;
    ++generation.current;
    active.current?.abort();
    setProfileFacts(null);
    setState("loading");
    // Other tabs hide protected state before any potentially uncertain mutation.
    try {
      localStorage.setItem("gigzlk.session.invalidate.v1", crypto.randomUUID());
    } catch {
      setState("unavailable");
      signingOut.current = false;
      return;
    }
    try {
      const result = await browserPhase3Client().logout();
      setState(result.kind === "success" ? "unauthenticated" : "pending");
    } catch {
      setState("pending");
    } finally {
      signingOut.current = false;
    }
  }, []);
  useEffect(() => {
    let mounted = true;
    queueMicrotask(() => {
      if (mounted) refresh();
    });
    const storage = (event: StorageEvent) => {
      if (
        event.key === null ||
        event.key === phase3BrowserFence ||
        event.key === phase3BrowserFence + ":generation" ||
        event.key === "gigzlk.session.invalidate.v1"
      )
        refresh();
    };
    const visible = () => {
      if (document.visibilityState === "visible") refresh();
      else {
        ++generation.current;
        active.current?.abort();
    setProfileFacts(null);
        setState("loading");
      }
    };
    const changed = () => refresh();
    window.addEventListener("storage", storage);
    window.addEventListener("pageshow", changed);
    window.addEventListener("gigzlk:session-changed", changed);
    document.addEventListener("visibilitychange", visible);
    return () => {
      mounted = false;
      cancel();
      window.removeEventListener("storage", storage);
      window.removeEventListener("pageshow", changed);
      window.removeEventListener("gigzlk:session-changed", changed);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [refresh, cancel, pathname]);
  return (
    <SessionContext.Provider value={{ state, profileFacts:state==='authenticated'?profileFacts:null, refresh, logout }}>
      {children}
    </SessionContext.Provider>
  );
}
export function useSession() {
  const value = useContext(SessionContext);
  if (!value) throw Error("Session provider required");
  return value;
}
export function SessionControls() {
  const { state, logout } = useSession();
  return state === "authenticated" ? (
    <>
      <Link prefetch={false} href="/worker">
        Worker workspace
      </Link>
      <Link prefetch={false} href="/publisher">
        Employer workspace
      </Link>
      <button className="button secondary" onClick={() => void logout()}>
        Sign out
      </button>
    </>
  ) : (
    <Link prefetch={false} href="/login">
      Sign In
    </Link>
  );
}
export function SessionStatus() {
  const { state, refresh } = useSession();
  return (
    <section className="card stack" aria-busy={state === "loading"}>
      <p role="status">{sessionMessages[state]}</p>
      {state !== "loading" && (
        <button className="button secondary" onClick={refresh}>
          Check current session
        </button>
      )}
      {(state === "expired" || state === "unauthenticated") && (
        <Link prefetch={false} href="/login">
          Continue to sign in
        </Link>
      )}
    </section>
  );
}
