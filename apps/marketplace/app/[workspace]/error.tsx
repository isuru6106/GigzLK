"use client";
export default function DashboardError({
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  return (
    <section className="card stack" role="alert">
      <h2>Workspace unavailable</h2>
      <p>No protected records are displayed. Retry loading this page.</p>
      <button className="button" onClick={retry}>
        Retry workspace
      </button>
    </section>
  );
}
