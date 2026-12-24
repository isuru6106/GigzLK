export default function Disputes() {
  return (
    <div className="stack">
      <div className="page-head">
        <p className="eyebrow">Dispute review</p>
        <h1>Review cases with the right context.</h1>
      </div>
      <section className="notice">
        <h2>No authorised case list loaded</h2>
        <p>
          The Dispute adapter is disconnected. This state does not mean there
          are no disputes.
        </p>
      </section>
      <section className="card">
        <h2>Decision and execution are separate</h2>
        <p>
          A recorded case decision does not confirm a refund, funds release or
          notification delivery. Removing a hold does not authorise release.
        </p>
        <p>
          Case history, internal notes and restricted evidence require
          server-enforced Admin field allowlists.
        </p>
        <button className="button" disabled>
          Decisions unavailable
        </button>
      </section>
    </div>
  );
}
