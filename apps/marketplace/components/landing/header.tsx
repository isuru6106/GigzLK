'use client';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { Menu, X, ArrowUpRight } from 'lucide-react';
export function Brand() { return <Link prefetch={false} className="landing-brand" href="/" aria-label="GigZLK home"><svg aria-hidden="true" width="33" height="33" viewBox="0 0 40 40"><rect width="40" height="40" rx="13" fill="currentColor" /><path d="M11 27 27 12M14 12h13v13" fill="none" stroke="var(--landing-canvas)" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" /></svg><span>GigZLK<span className="brand-period">.</span></span></Link>; }
export function LandingHeader() {
  const [open, setOpen] = useState(false); const trigger = useRef<HTMLButtonElement>(null);
  return <header className="landing-header" onKeyDown={e => { if (e.key === 'Escape' && open) { setOpen(false); trigger.current?.focus(); } }}><div className="landing-container header-row"><Brand /><button className="menu-trigger" ref={trigger} type="button" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} aria-controls="public-navigation" onClick={() => setOpen(v => !v)}>{open ? <X /> : <Menu />}</button><nav id="public-navigation" aria-label="Main navigation" className={open ? 'public-nav is-open' : 'public-nav'} onClick={() => { setOpen(false); if (open) trigger.current?.focus(); }}><Link prefetch={false} href="/jobs">Find jobs</Link><Link prefetch={false} href="/#how-it-works">How it works</Link><Link prefetch={false} href="/publisher">For publishers</Link><Link prefetch={false} href="/#faq">FAQ</Link><Link prefetch={false} href="/login" className="sign-in">Sign in</Link><Link prefetch={false} href="/publisher" className="landing-button header-cta">Post a job <ArrowUpRight size={16} /></Link></nav></div></header>;
}
