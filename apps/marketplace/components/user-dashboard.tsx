"use client";
import Link from "next/link";
import { dashboardGate } from "../lib/session-ui";
import { SessionStatus, useSession } from "./session-provider";
import { FeatureNavigation } from "./feature-reads";
import { DashboardRecords } from "./dashboard-records";
export function UserDashboard({
  workspace,
}: {
  workspace: "worker" | "publisher";
}) {
  const { state, profileFacts } = useSession();
  const worker = workspace === "worker";
  return (
    <div className="stack">
      <div className="page-head">
        <p className="eyebrow">
          {worker ? "Worker" : "Employer / Client"} workspace
        </p>
        <h1>{worker ? "Your worker dashboard" : "Your employer dashboard"}</h1>
        <p>
          Current session and resource permissions are required before account
          records can appear.
        </p>
      </div>
      <nav
        aria-label={
          worker
            ? "Worker workspace navigation"
            : "Employer workspace navigation"
        }
      >
        <Link prefetch={false} href="/jobs">
          Find work
        </Link>
        {" · "}<Link prefetch={false} href="/profile">Own profile</Link>
        {" · "}<Link prefetch={false} href="/contracts">Contracts view</Link>
        {" · "}
        <Link prefetch={false} href={worker ? "/publisher" : "/worker"}>
          {worker ? "Employer workspace" : "Worker workspace"}
        </Link>
      </nav>
      <FeatureNavigation />
      <SessionStatus />
      {dashboardGate(state, workspace, profileFacts) === "role-unverified" && (
        <section className="card" role="status">
          <h2>Dashboard permissions unavailable</h2>
          <p>
            The session response does not disclose your role.{" "}
            {worker ? "Worker" : "Publisher"} permission cannot be verified from
            profile metadata. Each record read requires separate server
            authorization.
          </p>
        </section>
      )}
      {dashboardGate(state, workspace, profileFacts) === "profile-verified" && (
        <section className="card" role="status">
          <h2>Active profile verified</h2>
          <p>
            {worker ? "Worker" : "Publisher"} profile revision{" "}
            {
              profileFacts?.profiles.find(
                (p) => p.kind === workspace.toUpperCase(),
              )?.revision
            }
            . This is profile metadata only, never record authorization or a
            revocation lease.
          </p>
        </section>
      )}
      {state === "authenticated" && (
        <DashboardRecords key={workspace} workspace={workspace} />
      )}
      <div className="grid">
        {(worker
          ? [
              "Profile editing unavailable",
              "Contracts and schedules locked",
              "Admin / MFA unavailable",
            ]
          : [
              "Business profile editing unavailable",
              "Contracts and schedules locked",
              "Admin / MFA unavailable",
            ]
        ).map((title) => (
          <section className="card" key={title}>
            <span className="badge warning">Permission required</span>
            <h2>{title}</h2>
            <p>No records loaded. This is not a confirmed empty account.</p>
          </section>
        ))}
      </div>
      <section className="card">
        <h2>Coming in later steps</h2>
        <ul>
          <li>
            Learning: requires configured live providers and current disclosure
            authority.
          </li>
          <li>
            Payments: live checkout remains gated; no transaction has been
            started.
          </li>
          <li>
            Chat and notifications: relay / inbox integration remains gated.
          </li>
          <li>AI matching: unavailable until reviewed domain attachment.</li>
        </ul>
      </section>
    </div>
  );
}
