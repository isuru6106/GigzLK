"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import {
  createBrowserServices,
  type BrowserResult,
} from "../../../../packages/bff/browser";
import type { Outputs } from "../../../../packages/bff/service-contracts";

export function ApplicationForm({ jobId }: { jobId: string }) {
  const client = useRef(createBrowserServices());
  const busy = useRef(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<BrowserResult<Outputs["jobs.apply"]>>();
  const locked = result?.kind === "pending" || result?.kind === "success";
  return (
    <form
      className="application-form"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy.current || locked) return;
        const message = String(
          new FormData(event.currentTarget).get("message") ?? "",
        );
        if (!message.trim() || message.length > 2000) {
          setResult({ kind: "invalid" });
          return;
        }
        busy.current = true;
        setLoading(true);
        try {
          setResult(
            await client.current.call("jobs.apply", { id: jobId, message }),
          );
        } catch {
          setResult({ kind: "unavailable" });
        } finally {
          busy.current = false;
          setLoading(false);
        }
      }}
    >
      <label htmlFor="application-message">Application message</label>
      <p id="application-help">
        Describe how you can help. Maximum 2,000 characters. No private
        credentials.
      </p>
      <textarea
        id="application-message"
        name="message"
        required
        maxLength={2000}
        aria-describedby="application-help"
        disabled={loading || locked}
      />
      <button className="market-button" disabled={loading || locked}>
        {loading
          ? "Submitting…"
          : result?.kind === "pending"
            ? "Recovery pending"
            : result?.kind === "success"
              ? "Application recorded"
              : "Submit application"}
      </button>
      <div aria-live="polite">
        {result?.kind === "success" ? (
          <p className="notice">
            Application recorded: {result.value.state}. This does not confirm an
            offer or assignment.
          </p>
        ) : (
          result && (
            <p className="notice" role="status">
              {result.kind === "pending"
                ? "Verification pending. Do not submit again; the original operation must be reconciled."
                : result.kind === "forbidden"
                  ? "You do not have permission to apply to this listing."
                  : result.kind === "unauthorized"
                    ? "An authorized session is required. Existing recovery restrictions remain in place."
                    : result.kind === "invalid"
                      ? "Enter an application message of up to 2,000 characters."
                      : "Application service unavailable. No application success is confirmed."}
            </p>
          )
        )}
      </div>
      {result?.kind === "unauthorized" && (
        <Link
          prefetch={false}
          className="text-link"
          href={"/login?returnTo=" + encodeURIComponent("/jobs/" + jobId)}
        >
          Sign in
        </Link>
      )}
    </form>
  );
}
