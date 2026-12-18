import { notFound } from 'next/navigation';
import Link from 'next/link';
import { demoJobs } from '../../../lib/jobs';
import { JobDetail as CurrentJobDetail } from '../../../components/marketplace/job-detail';
import { uuid } from '../../../../../packages/bff/service-contracts';
export function generateStaticParams() { return demoJobs.map(({ id }) => ({ id })); }
export default async function JobDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (uuid(id)) return <CurrentJobDetail id={id} />;
  const job = demoJobs.find(job => job.id === id);
  if (!job) notFound();
  return <div className="stack"><div className="page-head"><Link href="/jobs/samples">← Back to opportunities</Link><h1>{job.title}</h1><span className="badge">Synthetic sample · {job.category}</span></div><section className="card section"><h2>About this sample</h2><p>{job.description}</p><p>{job.location} · {job.schedule}</p><p>Budget and eligibility are unavailable. No publisher or approved opening is represented by this sample.</p><button className="button" disabled>Applications disconnected</button></section></div>;
}
