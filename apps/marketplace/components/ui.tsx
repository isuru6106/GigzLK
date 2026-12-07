export function StatusMessage({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="notice" role="status"><h2>{title}</h2><div>{children}</div></section>;
}
export function LoadingState() { return <p role="status">Loading opportunities…</p>; }
