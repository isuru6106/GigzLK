"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  dashboardSelection,
  dashboardPath,
  readDashboard,
  type RecordKind,
  type Selection,
  type RecordPage,
  type DashboardRecord,
  type DashboardResult,
} from "../lib/dashboard-records";
const messages = {
  unauthorized:
    "Sign in again to read your records (401 SESSION_INVALID). Existing recovery restrictions still apply.",
  concealed:
    "Record unavailable or access not permitted. Missing and nonparticipant records are not distinguished.",
  invalid: "Invalid record reference or pagination (400 INVALID_REQUEST).",
  unavailable:
    "Records temporarily unavailable (503 AUTH_UNAVAILABLE). Retry this read; no empty or cached success was substituted.",
};
const labels: Record<RecordKind, string> = {
  "publisher.jobs": "My published jobs",
  "applications.me": "My applications",
  "applications.job": "Applications for my job",
  "applications.read": "Participant application detail",
  "offers.list": "Offers for this account",
  "offers.read": "Offer detail",
};
function RecordCard({ record }: { record: DashboardRecord }) {
  return (
    <article className="card break">
      <h3>
        {"title" in record
          ? record.title
          : "applicationId" in record
            ? "Offer record"
            : "Application record"}
      </h3>
      <p>Reference: {record.id}</p>
      <p>
        {record.state} · Revision {record.revision}
      </p>
      {"title" in record ? (
        <>
          <p>{record.description}</p>
          <p>
            Listing budget: {record.budgetMinor} minor units. No earnings or
            currency inference.
          </p>
          <time>{record.publishedAt}</time>
        </>
      ) : "grossMinor" in record ? (
        <>
          <p>
            Job: {record.jobId} · Application: {record.applicationId}
          </p>
          <p>{record.grossMinor} LKR minor units</p>
          <p>
            Job revision {record.jobRevision} · Application revision{" "}
            {record.applicationRevision}
          </p>
          <p>
            Expiry observation:{" "}
            {record.expired
              ? "Expired while pending"
              : "Not reported as expired"}
          </p>
          <time>{record.expiresAt}</time>
          <p>
            {record.acceptedAt
              ? "Acceptance recorded; no assignment, funding or work-completion claim."
              : "No acceptance recorded."}
          </p>
        </>
      ) : (
        <>
          <p>
            Job: {record.jobId} · Captured job revision {record.jobRevision}
          </p>
          <time>{record.submittedAt}</time>
          <p>Application state does not establish a Contract or assignment.</p>
        </>
      )}
    </article>
  );
}
export function DashboardRecords({
  workspace,
}: {
  workspace: "worker" | "publisher";
}) {
  const choices: RecordKind[] =
    workspace === "publisher"
      ? [
          "publisher.jobs",
          "applications.job",
          "applications.read",
          "offers.list",
          "offers.read",
        ]
      : ["applications.me", "applications.read", "offers.list", "offers.read"];
  const [kind, setKind] = useState<RecordKind>(choices[0]),
    [reference, setReference] = useState(""),
    [limit, setLimit] = useState(20),
    [busy, setBusy] = useState(false),
    [result, setResult] = useState<DashboardResult>(),
    [currentAfter, setCurrentAfter] = useState<string | undefined>();
  const serial = useRef(0),
    active = useRef<AbortController | undefined>(undefined),
    working = useRef(false);
  const cancel = useCallback(() => {
    ++serial.current;
    active.current?.abort();
    working.current = false;
  }, []);
  useEffect(() => cancel, [cancel]);
  function clear() {
    cancel();
    setResult(undefined);
    setBusy(false);
    setCurrentAfter(undefined);
  }
  const list = !kind.endsWith(".read"),
    needsId = ["applications.job", "applications.read", "offers.read"].includes(
      kind,
    );
  async function load(after?: string) {
    if (working.current) return;
    working.current = true;
    const generation = ++serial.current,
      controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setResult(undefined);
    try {
      const input: Selection = {
        kind,
        ...(needsId ? { id: reference } : {}),
        ...(after ? { after } : {}),
        limit,
        list,
      };
      const selection = dashboardSelection(
        new URL("/api/v1" + dashboardPath(input), location.origin),
      );
      const value = await readDashboard(selection, controller.signal);
      if (serial.current !== generation || controller.signal.aborted) return;
      setResult(value);
      setCurrentAfter(after);
    } catch {
      if (serial.current === generation) setResult({ kind: "invalid" });
    } finally {
      if (serial.current === generation) {
        working.current = false;
        setBusy(false);
      }
    }
  }
  const value = result?.kind === "success" ? result.value : undefined,
    page = value && "items" in value ? (value as RecordPage) : undefined;
  return (
    <section
      className="stack"
      aria-label="Dashboard record reads"
      aria-busy={busy}
    >
      <h2>Your independently authorized records</h2>
      <p>
        Profile facts display kind/revision only. Each explicit read requires
        current session, action, persisted ownership and final disclosure
        permission from the BFF. These are read-only views.
      </p>
      <form
        className="stack card"
        onSubmit={(e) => {
          e.preventDefault();
          void load();
        }}
      >
        <label className="field">
          Dashboard record type
          <select
            value={kind}
            onChange={(e) => {
              clear();
              setKind(e.target.value as RecordKind);
            }}
          >
            {choices.map((key) => (
              <option key={key} value={key}>
                {labels[key]}
              </option>
            ))}
          </select>
        </label>
        {needsId && (
          <label className="field">
            {kind === "applications.job"
              ? "Job reference"
              : kind === "applications.read"
                ? "Application reference"
                : "Offer reference"}
            <input
              value={reference}
              onChange={(e) => {
                clear();
                setReference(e.target.value.trim());
              }}
              maxLength={36}
              required
              pattern="[0-9a-f-]{36}"
              autoComplete="off"
            />
          </label>
        )}
        {list && (
          <label className="field">
            Records per page
            <select
              value={limit}
              onChange={(e) => {
                clear();
                setLimit(Number(e.target.value));
              }}
            >
              {[20, 50, 100].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        )}
        <button className="button" disabled={busy}>
          {busy ? "Reading records…" : "Read records"}
        </button>
      </form>
      {busy && <p role="status">Loading current records…</p>}
      {!busy && !result && (
        <p role="status">
          No records requested. Profile verification is not record-read
          authority.
        </p>
      )}
      {result && result.kind !== "success" && (
        <p role="status">{messages[result.kind]}</p>
      )}
      {page && (
        <>
          <p role="status">
            {page.items.length === 0
              ? "No records in this authorized page."
              : `${page.items.length} records in this authorized page. Pagination is not a total or snapshot.`}
          </p>
          {page.items.map((row) => (
            <RecordCard key={row.id} record={row} />
          ))}
          <div className="toolbar">
            {currentAfter && (
              <button
                className="button secondary"
                disabled={busy}
                onClick={() => void load()}
              >
                First page
              </button>
            )}
            <button
              className="button secondary"
              disabled={busy || !page.nextCursor}
              onClick={() => void load(page.nextCursor ?? undefined)}
            >
              Next records page
            </button>
          </div>
        </>
      )}
      {value && !page && <RecordCard record={value as DashboardRecord} />}
      {kind.startsWith("offers.") && (
        <p>
          Offers for this account include both participant positions. No
          workspace-specific partition or action permission is inferred.
        </p>
      )}
    </section>
  );
}
