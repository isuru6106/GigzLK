"use client";
import { useEffect, useRef, useState } from "react";
import { browserPhase3Client } from "../lib/phase3-browser";
import { accountFailureMessage, sessionMessages } from "../lib/session-ui";
import { useSession } from "./session-provider";
import Link from "next/link";
type Action =
  | "LOGIN"
  | "REGISTER"
  | "VERIFY_EMAIL"
  | "REQUEST_PASSWORD_RESET"
  | "CONFIRM_PASSWORD_RESET";
export function Phase3AccountFlow({ action }: { action: Action }) {
  const { state: sessionState } = useSession();
  const [ready, setReady] = useState(false),
    [busy, setBusy] = useState(false),
    [success, setSuccess] = useState<string>(),
    [status, setStatus] = useState(
      "Prepare a secure browser context before submitting your account action.",
    );
  const token = useRef(""),
    captured = useRef<Action | undefined>(undefined),
    client = useRef<ReturnType<typeof browserPhase3Client> | undefined>(
      undefined,
    ),
    working = useRef(false);
  useEffect(() => {
    if (action === "VERIFY_EMAIL" || action === "CONFIRM_PASSWORD_RESET") {
      if (captured.current === action) return;
      captured.current = action;
      const url = new URL(location.href);
      token.current =
        action === "CONFIRM_PASSWORD_RESET"
          ? url.hash.slice(1)
          : (new URLSearchParams(url.hash.slice(1)).get("token") ?? "");
      history.replaceState(null, "", url.pathname); // Before any explicit exchange, no persistent token storage.
    }
  }, [action]);
  async function prepare() {
    if (working.current) return;
    working.current = true;
    setSuccess(undefined);
    setBusy(true);
    try {
      client.current ??= browserPhase3Client();
      const result = await client.current.prepare();
      setReady(result.kind === "ready");
      setStatus(
        result.kind === "ready"
          ? "Cookie context confirmed. Submit explicitly."
          : "Context unavailable or recovery pending (AUTH_UNAVAILABLE). No credentials were submitted.",
      );
    } catch {
      setStatus(
        "Secure coordinator unavailable. No credentials were submitted.",
      );
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  return (
    <section className="stack">
      <h2>Secure account access</h2>
      <button
        className="button"
        disabled={busy || ready}
        onClick={() => void prepare()}
      >
        Prepare secure context
      </button>
      {ready && (
        <form
          className="stack"
          onSubmit={async (event) => {
            event.preventDefault();
            if (working.current || !client.current) return;
            working.current = true;
            setSuccess(undefined);
            setBusy(true);
            const data = new FormData(event.currentTarget);
            const input: Record<string, string> = {};
            if (
              ["LOGIN", "REGISTER", "REQUEST_PASSWORD_RESET"].includes(action)
            )
              input.email = String(data.get("email"));
            if (["LOGIN", "REGISTER"].includes(action))
              input.password = String(data.get("password"));
            if (
              action === "VERIFY_EMAIL" ||
              action === "CONFIRM_PASSWORD_RESET"
            )
              input.token = token.current;
            if (action === "CONFIRM_PASSWORD_RESET")
              input.newPassword = String(data.get("password"));
            event.currentTarget.reset();
            try {
              const result = await client.current.submit(action, input);
              setReady(false);
              setSuccess(result.kind === "success" ? result.code : undefined);
              if (result.kind === "success" && result.code === "AUTHENTICATED")
                window.dispatchEvent(new Event("gigzlk:session-changed"));
              setStatus(
                result.kind === "success"
                  ? result.code === "RESET_REQUEST_ACCEPTED"
                    ? "Reset request accepted for processing; not email delivery."
                    : result.code === "AUTHENTICATED"
                      ? "Session cookie confirmed. Protected search still requires current permission."
                      : `${result.code}. No automatic next action was performed.`
                  : accountFailureMessage(result.code),
              );
            } catch {
              setReady(false);
              setStatus(
                "Authentication unavailable or original operation recovery pending (AUTH_UNAVAILABLE). Do not replace or resubmit.",
              );
            } finally {
              for (const key of Object.keys(input)) input[key] = "";
              token.current = "";
              working.current = false;
              setBusy(false);
            }
          }}
        >
          {["LOGIN", "REGISTER", "REQUEST_PASSWORD_RESET"].includes(action) && (
            <label className="field">
              Email
              <input
                type="email"
                name="email"
                autoComplete="email"
                maxLength={254}
                required
                disabled={busy}
              />
            </label>
          )}
          {["LOGIN", "REGISTER", "CONFIRM_PASSWORD_RESET"].includes(action) && (
            <label className="field">
              {action === "CONFIRM_PASSWORD_RESET"
                ? "New password"
                : "Password"}
              <input
                type="password"
                name="password"
                autoComplete={
                  action === "LOGIN" ? "current-password" : "new-password"
                }
                minLength={action === "LOGIN" ? 1 : 15}
                maxLength={128}
                required
                disabled={busy}
              />
            </label>
          )}
          <button className="button" disabled={busy}>
            {busy ? "Checking…" : "Submit account action"}
          </button>
        </form>
      )}
      {success === "AUTHENTICATED" && sessionState === "authenticated" && (
        <>
          <Link href="/worker" prefetch={false}>
            Worker dashboard
          </Link>
          <Link href="/publisher" prefetch={false}>
            Employer dashboard
          </Link>
          <Link href="/services#protected-search" prefetch={false}>
            Continue to protected search
          </Link>
        </>
      )}
      {(success === "VERIFIED" || success === "PASSWORD_RESET_COMPLETE") && (
        <Link href="/login" prefetch={false}>
          Continue to sign in
        </Link>
      )}
      <p role="status">
        {success === "AUTHENTICATED" && sessionState !== "authenticated"
          ? sessionMessages[sessionState]
          : status}
      </p>
      <button
        className="button secondary"
        disabled={busy}
        onClick={async () => {
          try {
            client.current ??= browserPhase3Client();
            await client.current.reconcile();
            setStatus(
              "Original operation remains recovery pending; context lookup does not authorize replacement.",
            );
          } catch {
            setStatus(
              "Recovery unavailable. Original operation remains pending.",
            );
          }
        }}
      >
        Read recovery context
      </button>
    </section>
  );
}
