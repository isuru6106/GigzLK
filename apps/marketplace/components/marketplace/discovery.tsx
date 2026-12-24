"use client";
import { useEffect, useRef, useState, useCallback } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Search,
  ArrowRight,
  SlidersHorizontal,
  X,
  BriefcaseBusiness,
  AlertCircle,
} from "lucide-react";
import {
  createBrowserServices,
  type BrowserResult,
} from "../../../../packages/bff/browser";
import type {
  JobView,
  Outputs,
} from "../../../../packages/bff/service-contracts";
import {
  parseDiscovery,
  discoveryUrl,
  formatLkrMinor,
  type DiscoveryQuery,
} from "../../lib/discovery";
import {readFailure} from '../../lib/feature-read';

export function ListingCard({ job }: { job: JobView }) {
  return (
    <article className="listing-card">
      <div className="listing-top">
        <span className="job-symbol">
          <BriefcaseBusiness size={22} />
        </span>
        <span className="neutral-tag">
          {job.state === "OPEN" ? "Open listing" : "Closed listing"}
        </span>
      </div>
      <h3>
        <Link prefetch={false} href={"/jobs/" + job.id}>
          {job.title}
        </Link>
      </h3>
      <p>{job.description}</p>
      <div className="listing-facts">
        <strong>{formatLkrMinor(job.budgetMinor)}</strong>
        <span>Total listing budget · pay unit not supplied</span>
      </div>
      <p className="fineprint">
        Location and schedule not supplied. Publisher profile and ratings
        unavailable.
      </p>
      <Link prefetch={false} className="text-link" href={"/jobs/" + job.id}>
        View listing <ArrowRight size={17} />
      </Link>
    </article>
  );
}
function ReadState({ kind, detail }: { kind: Exclude<BrowserResult<unknown>['kind'],'success'>; detail?: string }) {
  return (
    <div className="read-state" role="status">
      <AlertCircle size={25} />
      <h3>
        {kind === "unauthorized"
          ? "Sign in required"
          : kind === "forbidden"
            ? "Access not permitted"
            : kind === "invalid"
              ? "Check your search"
              : "Current listings unavailable"}
      </h3>
      <p>
        {detail ??
          (kind === "unauthorized"
            ? "An authorized session is required. Existing recovery restrictions still apply."
            : kind === "forbidden"
              ? "Your current permissions do not allow this read. Signing in again is not a substitute for permission."
              : kind === "invalid"
                ? "Use a keyword of up to 120 characters and a valid result cursor."
                : "Service unavailable. No sample data has been substituted.")}
      </p>
      <p className="fineprint">{readFailure(kind)}</p>
      {kind === "unauthorized" && (
        <Link
          prefetch={false}
          href="/login?returnTo=/jobs"
          className="text-link"
        >
          Sign in
        </Link>
      )}
    </div>
  );
}
export function Discovery({ featured = false }: { featured?: boolean }) {
  const search = useSearchParams().toString();
  const client = useRef(createBrowserServices());
  const serial = useRef(0);
  const abort = useRef<AbortController | null>(null);
  const [query, setQuery] = useState<DiscoveryQuery>({ limit: 20 }),
    [draft, setDraft] = useState(""),
    [result, setResult] = useState<BrowserResult<Outputs["jobs.list"]>>(),
    [loading, setLoading] = useState(true),
    [drawer, setDrawer] = useState(false);
  const [problem, setProblem] = useState<string>();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const load = useCallback(async (input: DiscoveryQuery) => {
    abort.current?.abort();
    const current = ++serial.current;
    const controller = new AbortController();
    abort.current = controller;
    setResult(undefined);
    setLoading(true);
    try {
      const next = await client.current.call(
        "jobs.list",
        input,
        controller.signal,
      );
      if (current === serial.current && !controller.signal.aborted)
        setResult(next);
    } catch {
      if (current === serial.current) setResult({ kind: "invalid" });
    } finally {
      if (current === serial.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    function restore() {
      try {
        const input = featured
          ? { limit: 3 }
          : parseDiscovery(new URLSearchParams(search));
        setQuery(input);
        setDraft(input.q ?? "");
        setProblem(undefined);
        void load(input);
      } catch (error) {
        abort.current?.abort();
        serial.current++;
        setLoading(false);
        setResult({ kind: "invalid" });
        setProblem(error instanceof Error ? error.message : "Invalid search");
      }
    }
    restore();
    return () => {
      abort.current?.abort();
    };
  }, [featured, load, search]);
  useEffect(() => {
    if (drawer) panel.current?.focus();
  }, [drawer]);
  function navigate(input: DiscoveryQuery) {
    if (featured) {
      void load(input);
      return;
    }
    const url = discoveryUrl(input);
    if (location.pathname + location.search === url) void load(input);
    else history.pushState(null, "", url);
  }
  function close() {
    setDrawer(false);
    trigger.current?.focus();
  }
  const next = result?.kind === "success" ? result.value.nextCursor : null;
  return (
    <section
      className={featured ? "featured-results" : "discovery"}
      aria-label={featured ? "Featured opportunities" : "Job discovery"}
    >
      {!featured && (
        <>
          <div className="browse-toolbar">
            <form
              role="search"
              onSubmit={(e) => {
                e.preventDefault();
                navigate({ q: draft.trim() || undefined, limit: query.limit });
              }}
            >
              <label className="sr-only" htmlFor="browse-q">
                Search current listings
              </label>
              <Search size={20} aria-hidden="true" />
              <input
                type="search"
                id="browse-q"
                maxLength={120}
                placeholder="Search shifts, skills, or roles..."
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
              <button className="market-button" type="submit">
                Search
              </button>
            </form>
            <button
              ref={trigger}
              className="filter-toggle"
              aria-controls="search-options"
              aria-expanded={drawer}
              onClick={() => setDrawer((v) => !v)}
            >
              <SlidersHorizontal size={18} />
              Search options
            </button>
          </div>
          <div className="browse-grid">
            <div
              id="search-options"
              ref={panel}
              tabIndex={-1}
              className={drawer ? "search-options expanded" : "search-options"}
              onKeyDown={(e) => {
                if (e.key === "Escape") close();
              }}
            >
              <div className="options-title">
                <h2>Search options</h2>
                <button onClick={close} aria-label="Close search options">
                  <X size={20} />
                </button>
              </div>
              <p>
                Public search supports keyword and cursor pagination only.
                Category, location and shift filters are not supported yet.
              </p>
              <Link
                prefetch={false}
                href="/services#protected-search"
                className="text-link"
              >
                Protected budget and sort search
              </Link>
              <label htmlFor="page-size">Results per page</label>
              <select
                id="page-size"
                value={query.limit}
                onChange={(e) =>
                  navigate({
                    ...query,
                    limit: Number(e.target.value),
                    after: undefined,
                  })
                }
              >
                {[10, 20, 50].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
              <Link prefetch={false} href="/jobs/samples" className="text-link">
                Explore labelled samples <ArrowRight size={16} />
              </Link>
            </div>
            <div className="browse-results">
              <div className="result-bar">
                <span>
                  {loading
                    ? "Checking current listings…"
                    : result?.kind === "success"
                      ? `${result.value.items.length} listings on this page`
                      : "Current opportunities"}
                </span>
                <span>Server order</span>
              </div>
              {query.q && (
                <div className="query-chip">
                  Keyword: {query.q}
                  <button
                    aria-label="Clear keyword"
                    onClick={() => navigate({ limit: query.limit })}
                  >
                    <X size={15} />
                  </button>
                </div>
              )}
              <Results result={result} loading={loading} detail={problem} />
              <div className="pagination">
                {query.after && (
                  <button
                    className="market-button secondary"
                    onClick={() => navigate({ q: query.q, limit: query.limit })}
                  >
                    First page
                  </button>
                )}
                {next && (
                  <button
                    className="market-button"
                    onClick={() => navigate({ ...query, after: next })}
                    disabled={loading}
                  >
                    Next page <ArrowRight size={16} />
                  </button>
                )}
                {result &&
                  result.kind !== "success" &&
                  result.kind !== "invalid" && (
                    <button
                      className="market-button secondary"
                      onClick={() => void load(query)}
                      disabled={loading}
                    >
                      Retry safe read
                    </button>
                  )}
              </div>
            </div>
          </div>
        </>
      )}
      {featured && (
        <>
          <Results result={result} loading={loading} />
          {result && result.kind !== "success" && (
            <button
              className="market-button secondary"
              onClick={() => void load({ limit: 3 })}
            >
              Retry safe read
            </button>
          )}
        </>
      )}
    </section>
  );
}
function Results({
  result,
  loading,
  detail,
}: {
  result?: BrowserResult<Outputs["jobs.list"]>;
  loading: boolean;
  detail?: string;
}) {
  if (loading)
    return (
      <div
        className="listing-grid"
        aria-busy="true"
        aria-label="Loading listings"
      >
        {[1, 2, 3].map((n) => (
          <div className="listing-skeleton" key={n}>
            <span />
            <span />
            <span />
          </div>
        ))}
        <span className="sr-only" role="status">
          Loading current listings
        </span>
      </div>
    );
  if (!result) return null;
  if (result.kind !== "success")
    return <ReadState kind={result.kind} detail={detail} />;
  return result.value.items.length ? (
    <div className="listing-grid">
      {result.value.items.map((job) => (
        <ListingCard key={job.id} job={job} />
      ))}
    </div>
  ) : (
    <div className="read-state" role="status">
      <BriefcaseBusiness />
      <h3>No open listings match this search.</h3>
      <p>Try a different keyword or clear your search.</p>
    </div>
  );
}
