"use client";
import { useRef, useState, useEffect } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CalendarDays,
  MapPin,
  Wallet,
  MessageSquare,
} from "lucide-react";
import {
  createBrowserServices,
  type BrowserResult,
} from "../../../../packages/bff/browser";
import type { JobView } from "../../../../packages/bff/service-contracts";
import { ApplicationForm } from "./application-form";
import { formatLkrMinor } from "../../lib/discovery";
export function JobDetail({ id }: { id: string }) {
  const client = useRef(createBrowserServices()),
    generation = useRef(0);
  const [result, setResult] = useState<BrowserResult<JobView>>(),
    [loading, setLoading] = useState(true),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const current = ++generation.current,
      controller = new AbortController();
    client.current
      .call("jobs.read", { id }, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted && generation.current === current) {
          setResult(value);
          setLoading(false);
        }
      });
    return () => {
      controller.abort();
    };
  }, [id, attempt]);
  return (
    <div className="detail-page">
      <Link prefetch={false} className="text-link" href="/jobs">
        <ArrowLeft size={17} />
        Back to opportunities
      </Link>
      {loading ? (
        <div className="listing-skeleton" aria-busy="true" role="status">
          Loading listing details…
        </div>
      ) : result?.kind === "success" ? (
        <>
          <div className="detail-heading">
            <span className="neutral-tag">{result.value.state}</span>
            <h1>{result.value.title}</h1>
            <p>
              Published{" "}
              <time dateTime={result.value.publishedAt}>
                {result.value.publishedAt.slice(0, 10)}
              </time>{" "}
              · Revision {result.value.revision}
            </p>
          </div>
          <div className="detail-grid">
            <div>
              <section className="detail-section">
                <h2>About the work</h2>
                <p className="job-description">{result.value.description}</p>
              </section>
              <section className="detail-section">
                <h2>The details that matter</h2>
                <div className="detail-facts">
                  <div>
                    <CalendarDays />
                    <h3>Schedule & timezone</h3>
                    <p>
                      Not supplied. Confirm before agreeing to an assignment.
                    </p>
                  </div>
                  <div>
                    <MapPin />
                    <h3>Location & work mode</h3>
                    <p>Not supplied by this listing.</p>
                  </div>
                  <div>
                    <Wallet />
                    <h3>Financial breakdown</h3>
                    <p>
                      No payment unit, worker net or fee breakdown has been
                      supplied. Listing budget is not promised earnings.
                    </p>
                  </div>
                </div>
                <p>
                  Requirements, publisher details, reviews and matching
                  highlights are unavailable in this response.
                </p>
              </section>
              <section id="apply" className="detail-section">
                <h2>Apply with context</h2>
                <p>
                  Submitting does not guarantee an offer or assignment.
                  Uncertain submissions keep their original operation and cannot
                  be resubmitted automatically.
                </p>
                {result.value.state === "OPEN" ? (
                  <ApplicationForm jobId={id} />
                ) : (
                  <p>Applications are unavailable for a closed listing.</p>
                )}
              </section>
            </div>
            <aside className="detail-action">
              <p className="market-kicker">Listing budget</p>
              <strong>{formatLkrMinor(result.value.budgetMinor)}</strong>
              <p>Total budget · payment unit not supplied</p>
              {result.value.state === "OPEN" ? (
                <a href="#apply" className="market-button">
                  Review application
                </a>
              ) : (
                <p role="status">This listing is closed.</p>
              )}
              <Link
                prefetch={false}
                href={"/login?returnTo=" + encodeURIComponent("/jobs/" + id)}
                className="text-link"
              >
                Sign in to your account
              </Link>
              <div className="message-boundary">
                <MessageSquare size={19} />
                <p>
                  Messaging requires an assignment and authorized conversation.
                  A job ID cannot open a chat.
                </p>
              </div>
              <Link prefetch={false} href="/services" className="text-link">
                Assignment service workspace
              </Link>
            </aside>
          </div>
        </>
      ) : (
        <div className="read-state" role="status">
          <h1>
            {result?.kind === "forbidden"
              ? "Listing access denied"
              : result?.kind === "unauthorized"
                ? "Sign in required"
                : "Listing details unavailable"}
          </h1>
          <p>
            {result?.kind === "forbidden"
              ? "Your permissions do not allow this read."
              : result?.kind === "unauthorized"
                ? "A current authorized session is required."
                : "The listing could not be disclosed. This does not establish whether it exists."}
          </p>
          <button
            className="market-button secondary"
            onClick={() => {
              setResult(undefined);
              setLoading(true);
              setAttempt((n) => n + 1);
            }}
          >
            Retry safe read
          </button>
          {result?.kind === "unauthorized" && (
            <Link
              prefetch={false}
              href={"/login?returnTo=" + encodeURIComponent("/jobs/" + id)}
            >
              Sign in
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
