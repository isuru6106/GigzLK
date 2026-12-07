import Link from 'next/link';
import { JobBrowser } from '../components/job-browser';
export default function Discover() {
  return <><section className="hero"><div><p className="eyebrow">Your time. Your next step.</p><h1>Find work that fits around your life.</h1><p className="intro muted">Discover part-time opportunities across Sri Lanka, and make room for what matters to you.</p><div className="actions"><a className="button" href="#browse-title">Explore opportunities</a><Link className="button secondary" href="/publisher">Looking for a team?</Link></div></div><aside className="panel"><p className="eyebrow">A clearer way to get started</p><h2>Local opportunities.<br />Useful details.<br />Informed choices.</h2><p className="muted">Explore the preview, see how matching is explained, and discover the worker and publisher workspaces.</p><span className="badge">Frontend preview · No live services</span></aside></section><JobBrowser /></>;
}
