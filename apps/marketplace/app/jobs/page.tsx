import type { Metadata } from 'next';
import { JobBrowser } from '../../components/job-browser';
export const metadata: Metadata = { title: 'Find work — sample browse', robots: { index: false, follow: true } };
export default function Jobs() { return <><section className="page-head"><p className="eyebrow">Explore the preview</p><h1>Find work that fits around your life.</h1><p className="intro muted">Browse sample opportunities across Sri Lanka. Live discovery remains independently gated.</p></section><JobBrowser /></>; }
