'use client';
import { useState } from 'react';
import Link from 'next/link';
import { demoJobs } from '../lib/jobs';
import { StatusMessage } from './ui';
import { LiveJobs } from './live-services';
export function JobBrowser() {
  const [query, setQuery] = useState('');
  const [location, setLocation] = useState('');
  const jobs = demoJobs.filter(job => `${job.title} ${job.category}`.toLowerCase().includes(query.toLowerCase()) && (!location || job.location === location));
  return <><LiveJobs /><section aria-labelledby="browse-title"><div className="section-heading"><h2 id="browse-title">Explore sample opportunities</h2><span className="muted">Browse a synthetic preview</span></div>
    <div className="toolbar"><div className="field"><label htmlFor="job-search">Search opportunities</label><input id="job-search" type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Try hospitality or retail" /></div><div className="field"><label htmlFor="job-location">Location</label><select id="job-location" value={location} onChange={e => setLocation(e.target.value)}><option value="">All sample locations</option><option>Colombo</option><option>Kandy</option><option>Galle</option></select></div></div>
    {jobs.length ? <div className="grid">{jobs.map(job => <article className="card" key={job.id}><span className="badge">{job.category} · Sample</span><h3>{job.title}</h3><p className="muted">{job.location} · Sri Lanka</p><p>{job.description}</p><p className="muted">{job.schedule}</p><Link className="button secondary" href={`/jobs/${job.id}`}>View sample details</Link></article>)}</div> : <StatusMessage title="No matching samples"><p>Try another keyword or location. This searches only the demo inventory.</p></StatusMessage>}
  </section></>;
}
