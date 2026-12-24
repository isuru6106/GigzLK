import Link from "next/link";
export default function Overview() {
  return (
    <>
      <div className="page-head">
        <p className="eyebrow">Administration</p>
        <h1>A focused space for platform review.</h1>
        <p className="intro muted">
          Review work will appear here after Admin authority and server-side
          response allowlists are connected.
        </p>
      </div>
      <section className="notice">
        <h2>Admin access is disconnected</h2>
        <p>
          No verified Admin role/MFA, account data or operational statistics
          have been loaded. This page grants no administrative permissions.
        </p>
      </section>
      <div className="grid">
        <section className="card">
          <span className="badge warning">Not connected</span>
          <h2>Dispute review</h2>
          <p>
            Keep case decisions, Payment execution and Notification delivery
            distinct.
          </p>
          <Link className="button secondary" href="/disputes">
            View review shell
          </Link>
        </section>
        <section className="card">
          <span className="badge warning">Not connected</span>
          <h2>Platform moderation</h2>
          <p>
            Authorised records and reviewed actions are required before
            moderation can be enabled.
          </p>
        </section>
        <section className="card">
          <span className="badge warning">Security gate</span>
          <h2>Separate Admin identity</h2>
          <p>
            Admin audience, session lifetime and MFA must be enforced by the
            reviewed server integration.
          </p>
        </section>
      </div>
    </>
  );
}
