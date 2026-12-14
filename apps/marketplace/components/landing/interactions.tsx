'use client';
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import Image from 'next/image';
import { Pause, Play, ArrowRight } from 'lucide-react';
import { creatives } from './content';
export function CurvedWorkShowcase() {
  const root = useRef<HTMLElement>(null);
  const [paused, setPaused] = useState(false);
  const [active, setActive] = useState(false);
  useEffect(() => {
    let inView = false;
    const sync = () => setActive(inView && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; sync(); });
    if (root.current) observer.observe(root.current);
    document.addEventListener('visibilitychange', sync);
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange', sync); };
  }, []);
  return <figure ref={root} className="showcase" aria-label="Illustrative work categories" data-running={active && !paused}><div className="showcase-stage" tabIndex={0} role="region" aria-label="Work illustration gallery; scroll horizontally on small screens"><div className="arc-track" aria-hidden="true">{creatives.map((card, i) => <div className="arc-card" key={card.asset} style={{ '--angle': `${(i - 4) * 18}deg` } as CSSProperties}><Image src={`/landing/${card.asset}.svg`} alt="" width={240} height={230} sizes="240px" loading={i === 4 ? 'eager' : 'lazy'} /><div><span>{card.category}</span><p>{card.title}</p><span className="card-arrow"><ArrowRight size={18} /></span></div></div>)}</div></div><figcaption><span>Illustrative work categories · original artwork, not vacancies</span><button type="button" aria-pressed={paused} onClick={() => setPaused(p => !p)}>{paused ? <Play size={14} /> : <Pause size={14} />}<span>{paused ? 'Resume' : 'Pause'} motion</span></button></figcaption></figure>;
}
const steps = {
  worker: [ ['Build your profile', 'Bring your skills and experience into focus.'], ['Explore jobs and apply', 'Find details that help you make an informed choice.'], ['Confirm your assignment', 'Agree on the work before getting started.'], ['Complete work and track its status', 'Follow confirmed updates, one stage at a time.'] ],
  publisher: [ ['Describe the work', 'Share the task, schedule and useful details.'], ['Review applicants', 'Consider the people and the fit for your needs.'], ['Confirm assignments', 'Make expectations clear before work begins.'], ['Review completion and payment status', 'Treat approval, release and payout as distinct stages.'] ],
} as const;
export function HowItWorks() {
  const [audience, setAudience] = useState<'worker' | 'publisher'>('worker');
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const select = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault(); const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - index;
    setAudience(next === 0 ? 'worker' : 'publisher'); tabs.current[next]?.focus();
  };
  return <><div className="audience-tabs" role="tablist" aria-label="How GigZLK works">{(['worker', 'publisher'] as const).map((name, i) => <button key={name} ref={node => { tabs.current[i] = node; }} id={`tab-${name}`} role="tab" aria-selected={audience === name} aria-controls={`steps-${name}`} tabIndex={audience === name ? 0 : -1} onClick={() => setAudience(name)} onKeyDown={e => select(e, i)}>{name === 'worker' ? 'For workers' : 'For publishers'}</button>)}</div>{(['worker', 'publisher'] as const).map(name => <div key={name} role="tabpanel" id={`steps-${name}`} aria-labelledby={`tab-${name}`} hidden={audience !== name} tabIndex={0}><ol className="steps-grid">{steps[name].map(([title, copy], i) => <li key={title}><span className="step-number">0{i + 1}</span><h3>{title}</h3><p>{copy}</p></li>)}</ol></div>)}<p className="steps-note">A guide to the intended journey. Live account actions remain unavailable in this preview.</p></>;
}
