import Link from "next/link";
import { LockKeyhole, ArrowLeft, ArrowUpRight } from "lucide-react";
import { AuthAdmissionUnavailable } from "../auth-admission";
import { safeReturn } from "../../lib/discovery";
import { Phase3AccountFlow } from "../phase3-account-flow";
export function AuthScreen({
  kind,
  returnTo,
}: {
  kind: "login" | "register" | "reset";
  returnTo?: string | null;
}) {
  const login = kind === "login";
  const title = login
    ? "Sign in to GigZLK"
    : kind === "register"
      ? "Create your account"
      : "Reset your password";
  return (
    <section className="auth-layout">
      <aside className="auth-brand-panel">
        <Link prefetch={false} href="/" className="auth-back">
          <ArrowLeft size={17} />
          Back to GigZLK
        </Link>
        <div>
          <p className="market-kicker">Work, with possibility.</p>
          <h2>
            A little flexibility.
            <br />A new direction.
          </h2>
          <p>
            Find your place in the world of local work. Start with a look
            around.
          </p>
        </div>
        <span>GigZLK · Sri Lankan university project</span>
      </aside>
      <div className="auth-content">
        <span className="auth-lock">
          <LockKeyhole size={25} />
        </span>
        <p className="market-kicker">
          {login
            ? "Welcome back"
            : kind === "register"
              ? "Join GigZLK"
              : "Account help"}
        </p>
        <h1>{title}</h1>
        <p>
          Account actions require a confirmed secure browser context. If
          authentication is unavailable, no protected data is shown. Credentials
          are submitted only to the same-origin BFF.
        </p>
        <Phase3AccountFlow
          action={
            kind === "login"
              ? "LOGIN"
              : kind === "register"
                ? "REGISTER"
                : "REQUEST_PASSWORD_RESET"
          }
        />
        <Link
          prefetch={false}
          className="market-button"
          href={safeReturn(returnTo ?? null)}
        >
          Explore opportunities <ArrowUpRight size={17} />
        </Link>
        <div className="auth-links">
          <Link prefetch={false} href="/login">
            Sign In
          </Link>
          <Link prefetch={false} href="/register">
            Join Free
          </Link>
          <Link prefetch={false} href="/forgot-password">
            Forgot password?
          </Link>
        </div>
        {login && <AuthAdmissionUnavailable />}
      </div>
    </section>
  );
}
