"use client";
import { useRef, useState } from "react";
import {
  createBrowserServices,
  type BrowserResult,
} from "../../../packages/bff/browser";
import type { Outputs } from "../../../packages/bff/service-contracts";
import { protectedSearch } from "../lib/protected-search";
import { ListingCard } from "./marketplace/discovery";
import {
  jobCatalogues,
  jobCatalogueVersion,
} from "../../../packages/bff/job-catalogues";
const sorts = [
  ["id_asc", "Listing ID ascending (default)"],
  ["id_desc", "Listing ID descending"],
  ["pay_asc", "Budget: low to high"],
  ["pay_desc", "Budget: high to low"],
  ["newest", "Published: newest first"],
  ["oldest", "Published: oldest first"],
] as const;
export function ProtectedJobSearch() {
  const client = useRef(createBrowserServices()),
    busy = useRef(false);
  const [result, setResult] = useState<BrowserResult<Outputs["jobs.list"]>>(),
    [loading, setLoading] = useState(false),
    [problem, setProblem] = useState(""),
    [hasNext, setHasNext] = useState(false);
  const cursor = useRef<string | undefined>(undefined),
    selectors = useRef("");
  return (
    <section
      id="protected-search"
      className="stack"
      aria-busy={loading}
      data-read-state={
        loading ? "loading" : problem ? "invalid" : (result?.kind ?? "idle")
      }
    >
      <h2>Protected listing search</h2>
      <p>
        Requires current session and discovery permission. No anonymous
        fallback. Budget is the total publisher budget in integer LKR minor
        units, not hourly pay. This composition may remain unavailable.
      </p>
      <form
        className="stack card"
        onSubmit={async (event) => {
          event.preventDefault();
          if (busy.current) return;
          const fields = new FormData(event.currentTarget),
            params = new URLSearchParams();
          for (const key of [
            "q",
            "minPay",
            "maxPay",
            "sort",
            "category",
            "location",
            "shiftType",
          ]) {
            const value = String(fields.get(key) ?? "").trim();
            if (value) params.set(key, value);
          }
          params.set("limit", "20");
          const next =
            (event.nativeEvent as SubmitEvent).submitter?.getAttribute(
              "name",
            ) === "next";
          if (next && selectors.current === params.toString() && cursor.current)
            params.set("after", cursor.current);
          else cursor.current = undefined;
          busy.current = true;
          setLoading(true);
          setResult(undefined);
          setProblem("");
          try {
            const input = protectedSearch(params);
            params.delete("after");
            selectors.current = params.toString();
            const response = await client.current.call("jobs.list", input);
            setResult(response);
            cursor.current =
              response.kind === "success"
                ? (response.value.nextCursor ?? undefined)
                : undefined;
          } catch (error) {
            setProblem(
              error instanceof Error &&
                /^(Unknown (category|location|shiftType)|Invalid|Unsupported|Duplicate|Unknown query)/.test(
                  error.message,
                )
                ? "Unknown category, location, shift type or invalid search fields (400 INVALID_REQUEST)."
                : "Check search fields (400 INVALID_REQUEST).",
            );
            cursor.current = undefined;
          } finally {
            setHasNext(!!cursor.current);
            busy.current = false;
            setLoading(false);
          }
        }}
      >
        <label className="field">
          Protected keyword
          <input name="q" maxLength={120} />
        </label>
        <label className="field">
          Minimum budget (LKR minor units)
          <input name="minPay" inputMode="numeric" pattern="[1-9][0-9]{0,9}" />
        </label>
        <label className="field">
          Maximum budget (LKR minor units)
          <input name="maxPay" inputMode="numeric" pattern="[1-9][0-9]{0,9}" />
        </label>
        <label className="field">
          Protected sort
          <select name="sort">
            {sorts.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="stack" style={{ minWidth: 0 }}>
          <legend>Canonical filters — {jobCatalogueVersion}</legend>
          <p>
            All selected fields must match. Population is not yet available in
            the normal service; unavailable filters return an error, never
            unfiltered results.
          </p>
          {(["category", "location", "shiftType"] as const).map((field) => (
            <div className="field" key={field}>
              <label htmlFor={"catalogue-" + field}>
                {field === "category"
                  ? "Category"
                  : field === "location"
                    ? "Location (district)"
                    : "Shift type"}
              </label>
              <select id={"catalogue-" + field} name={field}>
                <option value="">
                  Any {field === "shiftType" ? "shift type" : field}
                </option>
                {jobCatalogues[field].map((entry) => (
                  <option key={entry.value} value={entry.value}>
                    {entry.label}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </fieldset>
        <button className="button" disabled={loading}>
          Search protected listings
        </button>
        {hasNext && (
          <button className="button" name="next" disabled={loading}>
            Next protected page
          </button>
        )}
      </form>
      {loading && <p role="status">Loading protected listings?</p>}
      {problem && <p role="alert">{problem}</p>}
      {result && result.kind !== "success" && (
        <p role="status">
          {result.kind === "unauthorized"
            ? "Sign in required. Existing recovery restrictions still apply."
            : result.kind === "forbidden"
              ? "Access not permitted. Signing in again does not grant permission."
              : result.kind === "invalid"
                ? "Search rejected (400 INVALID_REQUEST). Check the selected catalogue values. Your filters have not been removed."
                : "Protected search unavailable (503). Catalogue population, schema or authority may be unavailable. Your filters have not been ignored; no unfiltered or sample fallback was made."}
        </p>
      )}
      {result?.kind === "success" && (
        <div className="listing-grid">
          {result.value.items.length ? (
            result.value.items.map((job) => (
              <ListingCard key={job.id} job={job} />
            ))
          ) : (
            <p>No open listings match this protected search.</p>
          )}
        </div>
      )}
    </section>
  );
}
