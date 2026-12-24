"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  createBrowserServices,
  type BrowserResult,
} from "../../../packages/bff/browser";
import {
  uuid,
  type Inputs,
  type Outputs,
} from "../../../packages/bff/service-contracts";
import { learningSummary, readFailure } from "../lib/feature-read";
import { createChatTombstones } from "../lib/chat-tombstones";
import { SessionStatus, useSession } from "./session-provider";
import { ProtectedJobSearch } from "./protected-job-search";
type ReadOperation =
  "learning.course" | "learning.progress" | "payments.read" | "chat.history";
export function FeatureNavigation() {
  return (
    <nav className="toolbar" aria-label="Feature reads">
      <Link prefetch={false} href="/jobs">
        Find work
      </Link>
      <Link prefetch={false} href="/search">
        Protected filters
      </Link>
      <Link prefetch={false} href="/learning">
        Learning
      </Link>
      <Link prefetch={false} href="/payments">
        Payments
      </Link>
      <Link prefetch={false} href="/notifications">
        Notifications
      </Link>
      <Link prefetch={false} href="/chat">
        Chat
      </Link>
    </nav>
  );
}
function AuthorizedRead({ operation }: { operation: ReadOperation }) {
  const client = useRef(createBrowserServices()),
    active = useRef<AbortController | undefined>(undefined),
    serial = useRef(0),
    locked = useRef(false);
  const [reference, setReference] = useState(""),
    [busy, setBusy] = useState(false),
    [result, setResult] = useState<BrowserResult<Outputs[ReadOperation]>>();
  const [tombstones] = useState(createChatTombstones);
  const cancel = useCallback(() => {
    active.current?.abort();
  }, []);
  useEffect(() => cancel, [cancel]);
  function clear() {
    ++serial.current;
    active.current?.abort();
    locked.current = false;
    setBusy(false);
    setResult(undefined);
  }
  async function load() {
    if (locked.current) return;
    if (!uuid(reference)) {
      setResult({ kind: "invalid" });
      return;
    }
    locked.current = true;
    const version = ++serial.current,
      controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setResult(undefined);
    try {
      const input: Inputs[ReadOperation] = { id: reference };
      const response = await client.current.call(
        operation,
        input,
        controller.signal,
      );
      if (controller.signal.aborted || version !== serial.current) return;
      if (response.kind === "success") {
        if (
          operation === "learning.course" ||
          operation === "learning.progress"
        )
          learningSummary(
            response.value as Outputs["learning.course"],
            operation === "learning.progress",
          );
        if (operation === "chat.history") {
          setResult({
            kind: "success",
            value: tombstones.merge(
              reference,
              response.value as Outputs["chat.history"],
            ),
          });
          return;
        }
      }
      setResult(response);
    } catch {
      if (!controller.signal.aborted && version === serial.current)
        setResult({ kind: "unavailable" });
    } finally {
      if (version === serial.current) {
        locked.current = false;
        setBusy(false);
      }
    }
  }
  const value = result?.kind === "success" ? result.value : undefined;
  return (
    <section className="stack" aria-busy={busy}>
      <form
        className="stack card"
        onSubmit={(e) => {
          e.preventDefault();
          void load();
        }}
      >
        <label className="field">
          {operation === "payments.read"
            ? "Payment record ID"
            : operation === "chat.history"
              ? "Conversation ID"
              : "Course ID"}
          <input
            value={reference}
            onChange={(e) => {
              clear();
              setReference(e.target.value.trim());
            }}
            required
            maxLength={36}
            pattern="[0-9a-f-]{36}"
            autoComplete="off"
          />
        </label>
        <button className="button" disabled={busy}>
          {busy ? "Loading record…" : "Read current record"}
        </button>
      </form>
      {busy && <p role="status">Loading current record…</p>}
      {!result && !busy && (
        <p role="status">
          No record loaded. Enter a reference you are authorized to read; this
          is not a catalogue or a confirmed empty account.
        </p>
      )}
      {result && result.kind !== "success" && (
        <p role="status">{readFailure(result.kind)}</p>
      )}
      {value &&
        operation.startsWith("learning.") &&
        (() => {
          const v = value as Outputs["learning.course"];
          return (
            <article className="card" aria-label="Learning summary">
              <h2>{v.title ?? "My course progress"}</h2>
              <p>
                {v.state} · Revision {v.revision}
              </p>
              <p>
                {operation === "learning.course"
                  ? "Lessons in course"
                  : "Self-reported lesson acknowledgements"}
                : {v.count}
              </p>
              {operation === "learning.progress" && (
                <p>
                  Self-reported progress is not assessment certification, an
                  external qualification or verified job eligibility.
                </p>
              )}
            </article>
          );
        })()}
      {value &&
        operation === "payments.read" &&
        (() => {
          const v = value as Outputs["payments.read"];
          return (
            <article className="card" aria-label="Payment record">
              <h2>Payment record status</h2>
              <p>
                {v.grossMinor} minor units · {v.currency}
              </p>
              <p>Version {v.version}</p>
              <p>{v.holdActive ? "Active hold" : "No active hold"}</p>
              <p>{v.fundedAt ? "Funding recorded" : "Funding not recorded"}</p>
              <p>
                {v.approvedAt
                  ? "Work approval recorded"
                  : "Approval not recorded"}
              </p>
              <p>
                {v.releasedAt
                  ? "Internal release recorded; external payout is separate."
                  : "Release not recorded"}
              </p>
              <p>
                This record is not PayHere checkout or external transaction
                confirmation.
              </p>
            </article>
          );
        })()}
      {value &&
        operation === "chat.history" &&
        (() => {
          const rows = value as Outputs["chat.history"];
          return rows.length ? (
            <ol className="stack" aria-label="Conversation history">
              {rows.map((row) => (
                <li className="card" key={row.sequence}>
                  <p>{row.text === null ? "Message unavailable" : row.text}</p>
                  <time>{row.createdAt}</time>
                </li>
              ))}
            </ol>
          ) : (
            <p role="status">
              No messages in this authorized history page. This does not prove
              the entire conversation is empty.
            </p>
          );
        })()}
    </section>
  );
}
export function FeatureRead({ operation }: { operation: ReadOperation }) {
  const { state } = useSession();
  // Unmount and discard private results on session checks, expiry, tab changes,
  // logout or quarantine. AUTHENTICATED grants no role/resource permission.
  return (
    <>
      <SessionStatus />
      {state === "authenticated" ? (
        <AuthorizedRead key={operation} operation={operation} />
      ) : (
        <p>Resource reads are locked until the current session is confirmed.</p>
      )}
    </>
  );
}
export function LearningReads() {
  const [progress, setProgress] = useState(false);
  return (
    <div className="stack">
      <h1>Learning</h1>
      <FeatureNavigation />
      <p>
        Read-only course and progress summaries. Live reads require configured
        custody, grants and independent freshness/restore authority; missing
        providers remain unavailable.
      </p>
      <label className="field">
        Learning view
        <select
          value={progress ? "progress" : "course"}
          onChange={(e) => setProgress(e.target.value === "progress")}
        >
          <option value="course">Course summary</option>
          <option value="progress">My course progress</option>
        </select>
      </label>
      <FeatureRead
        operation={progress ? "learning.progress" : "learning.course"}
      />
      <section className="card">
        <h2>Learning paths and enrolment</h2>
        <p>
          No browser path catalogue is available. Lesson bodies, enrolment,
          assessments and completion mutations are not attached here.
        </p>
      </section>
    </div>
  );
}
export function PaymentReads() {
  return (
    <div className="stack">
      <h1>Payments and PayHere</h1>
      <FeatureNavigation />
      <FeatureRead operation="payments.read" />
      <section className="card">
        <h2>PayHere checkout unavailable</h2>
        <p>
          Live checkout requires approved cutover flags and staging
          verification. No browser checkout-intent status contract is attached;
          no checkout or transaction has been started.
        </p>
        <button className="button" disabled>
          Live checkout unavailable
        </button>
      </section>
    </div>
  );
}
export function ChatReads() {
  return (
    <div className="stack">
      <h1>Conversation history</h1>
      <FeatureNavigation />
      <p>
        Explicit current HTTP history reads only. Sender identity is not
        displayed. Resource membership and disclosure are enforced by the BFF.
      </p>
      <FeatureRead operation="chat.history" />
      <section className="card">
        <h2>Live Chat gated</h2>
        <p>
          Live redaction relay remains disabled. This page does not connect
          Socket.IO, send messages, claim delivery or maintain a live
          synchronized conversation. Refresh history explicitly; later session
          checks discard the displayed page.
        </p>
      </section>
    </div>
  );
}
export function NotificationShell() {
  return (
    <div className="stack">
      <h1>Notifications</h1>
      <FeatureNavigation />
      <SessionStatus />
      <section className="card" aria-label="Notification inbox">
        <h2>Inbox unavailable</h2>
        <p role="status">
          No reviewed browser inbox list or mark-read endpoint is attached. No
          notifications loaded; this is not a confirmed empty inbox.
        </p>
        <ul aria-label="Notification list" />
        <button className="button" disabled>
          Inbox unavailable
        </button>
        <p>
          A notification invalidation event is not inbox content or delivery
          confirmation. No recipient ID is collected.
        </p>
      </section>
    </div>
  );
}
export function ProtectedSearchPage() {
  const { state } = useSession();
  return (
    <div className="stack">
      <h1>Protected listing search</h1>
      <FeatureNavigation />
      <SessionStatus />
      {state === "authenticated" ? (
        <ProtectedJobSearch />
      ) : (
        <p>
          Protected filters require a confirmed current session. Public browsing
          remains available through Find work.
        </p>
      )}
    </div>
  );
}
