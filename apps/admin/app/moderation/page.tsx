export default function Page() {
  return (
    <div className="stack">
      <h1>Moderation unavailable</h1>
      <section className="card">
        <p>
          No reviewed Admin moderation list or mutation endpoint is attached. No
          records loaded; this is not a confirmed empty moderation queue.
        </p>
        <p>
          Admin role, audience, MFA and resource disclosure must be verified
          before any privileged panel can be opened.
        </p>
        <button className="button" disabled>
          Admin actions unavailable
        </button>
      </section>
      <section className="card">
        <h2>Live controls remain gated</h2>
        <p>
          Approvals, Learning provider provisioning, PayHere live controls, AI
          attachment and Chat relay switches require reviewed owner contracts
          and cutover approval. No live toggles are offered.
        </p>
      </section>
    </div>
  );
}
