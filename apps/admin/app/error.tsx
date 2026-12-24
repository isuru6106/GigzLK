"use client";
export default function ErrorPage({
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  return (
    <section className="card" role="alert">
      <h1>Admin workspace unavailable</h1>
      <p>
        No privileged records are displayed. Retry the page to recheck
        availability.
      </p>
      <button className="button" onClick={retry}>
        Retry Admin page
      </button>
    </section>
  );
}
