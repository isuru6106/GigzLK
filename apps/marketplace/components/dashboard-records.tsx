"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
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
type ReadView = Readonly<{
  kind: RecordKind;
  reference: string;
  limit: number;
  after?: string;
  jobId?: string;
}>;
function RecordCard({ record, children }: { record: DashboardRecord; children?: ReactNode }) {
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
      {children && <div className="toolbar">{children}</div>}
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
    [currentAfter, setCurrentAfter] = useState<string | undefined>(),
    [jobId, setJobId] = useState<string | undefined>(),
    [history, setHistory] = useState<ReadView[]>([]);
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
    setJobId(undefined);
    setHistory([]);
  }
  const list = !kind.endsWith(".read"),
    needsId = ["applications.job", "applications.read", "offers.read"].includes(
      kind,
    );
  const view = (): ReadView => ({ kind, reference, limit, after: currentAfter, jobId });
  function select(target: ReadView) {
    cancel();
    setResult(undefined);
    setKind(target.kind);
    setReference(target.reference);
    setLimit(target.limit);
    setCurrentAfter(target.after);
    setJobId(target.jobId);
    void load(target.after, target);
  }
  function navigate(target: ReadView) {
    setHistory((previous) => [...previous, view()]);
    select(target);
  }
  function back() {
    const target = history.at(-1);
    if (!target) return;
    setHistory((previous) => previous.slice(0, -1));
    select(target);
  }
  async function load(after?: string, target: ReadView = view()) {
    if (working.current) return;
    working.current = true;
    const generation = ++serial.current,
      controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setResult(undefined);
    setCurrentAfter(after);
    try {
      const input: Selection = {
        kind: target.kind,
        ...(["applications.job", "applications.read", "offers.read"].includes(target.kind) ? { id: target.reference } : {}),
        ...(after ? { after } : {}),
        limit: target.limit,
        list: !target.kind.endsWith(".read"),
      };
      const selection = dashboardSelection(
        new URL("/api/v1" + dashboardPath(input), location.origin),
      );
      const value = await readDashboard(selection, controller.signal);
      if (serial.current !== generation || controller.signal.aborted) return;
      if (target.jobId && value.kind === "success") {
        // No owner-job detail endpoint exists. Re-read the original authorized
        // page, then select only the returned Job. Never fall back to discovery
        // (which excludes closed Jobs) or an old row if it has disappeared.
        const record = "items" in value.value
          ? value.value.items.find((row) => row.id === target.jobId && "title" in row)
          : undefined;
        setResult(record ? { kind: "success", value: record } : { kind: "concealed" });
      } else setResult(value);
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
  function actions(record: DashboardRecord) {
    if ("title" in record) return <>
      {!jobId && <button className="button secondary" onClick={() => navigate({ ...view(), jobId: record.id })}>View job details</button>}
      <button className="button secondary" onClick={() => navigate({ kind: "applications.job", reference: record.id, limit })}>View applications for this job</button>
    </>;
    if ("applicationId" in record) return <>
      {kind !== "offers.read" && <button className="button secondary" onClick={() => navigate({ kind: "offers.read", reference: record.id, limit })}>View offer details</button>}
      <button className="button secondary" onClick={() => navigate({ kind: "applications.read", reference: record.applicationId, limit })}>View related application</button>
    </>;
    return kind !== "applications.read" && <button className="button secondary" onClick={() => navigate({ kind: "applications.read", reference: record.id, limit })}>View application details</button>;
  }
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
      {history.length > 0 && <button className="button secondary" onClick={back}>
        Back to {history.at(-1)?.jobId ? "published job detail" : labels[history.at(-1)!.kind]}
      </button>}
      <p role="status">Viewing: {jobId ? "Published job detail" : labels[kind]}</p>
      <form
        className="stack card"
        onSubmit={(e) => {
          e.preventDefault();
          void load(currentAfter);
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
            <RecordCard key={row.id} record={row}>{actions(row)}</RecordCard>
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
      {value && !page && <RecordCard record={value as DashboardRecord}>{actions(value as DashboardRecord)}</RecordCard>}
      {kind.startsWith("offers.") && (
        <p>
          Offers for this account include both participant positions. No
          workspace-specific partition or action permission is inferred.
        </p>
      )}
    </section>
  );
}
