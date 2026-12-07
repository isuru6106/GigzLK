import { notFound } from 'next/navigation';
import { StatusMessage } from '../../components/ui';
const sections = { worker: ['Your worker workspace', 'Profile', 'Applications and offers', 'Contracts and schedules'], publisher: ['Your publisher workspace', 'Job drafts', 'Applications and offers', 'Contracts and approvals'] } as const;
export function generateStaticParams() { return [{ workspace: 'worker' }, { workspace: 'publisher' }]; }
export default async function Workspace({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  if (workspace !== 'worker' && workspace !== 'publisher') notFound();
  const [title, ...areas] = sections[workspace];
  return <><div className="page-head"><p className="eyebrow">Workspace preview</p><h1>{title}</h1><p className="intro muted">A place to manage your next step, from first conversation to completed work.</p></div><StatusMessage title="Account services are disconnected"><p>This public shell contains no account data. Live access requires the reviewed Auth and BFF integration.</p></StatusMessage><div className="grid">{areas.map(area => <section className="card" key={area}><span className="badge warning">Not connected</span><h2>{area}</h2><p>Sign-in and authorised data access are required before this area can be used.</p></section>)}</div><section className="section card"><h2>During and after the job</h2><p>Attendance, completion, payments, chat, notifications, reviews and disputes will appear here when their authorised integrations are available.</p><p className="muted">No records or permitted actions have been loaded.</p></section></>;
}
