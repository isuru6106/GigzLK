'use client';
import { useState } from 'react';
import type { Recommendation } from '../lib/recommendations';
import { filterRecommendations, scoreLabel } from '../lib/recommendations';
import { StatusMessage } from './ui';
type DemoState = 'results' | 'loading' | 'empty' | 'unavailable' | 'unauthorized';
export function RecommendationBrowser({ items }: { items: Recommendation[] }) {
  const [schedule, setSchedule] = useState(false);
  const [location, setLocation] = useState(false);
  const [state, setState] = useState<DemoState>('results');
  const visible = filterRecommendations(items, schedule, location);
  return <><div className="toolbar"><label className="field">Preview state<select value={state} onChange={e => setState(e.target.value as DemoState)}><option value="results">Results</option><option value="loading">Loading</option><option value="empty">Empty</option><option value="unavailable">Unavailable</option><option value="unauthorized">Unauthorized</option></select></label><label className="check"><input type="checkbox" checked={schedule} onChange={e => setSchedule(e.target.checked)} />Hide known schedule conflicts</label><label className="check"><input type="checkbox" checked={location} onChange={e => setLocation(e.target.checked)} />Hide known location mismatches</label></div>
    {state === 'loading' && <p role="status">Loading recommendation preview…</p>}
    {state === 'unavailable' && <StatusMessage title="Recommendations unavailable"><p>The service could not be reached in this simulated state. This is not an empty result.</p></StatusMessage>}
    {state === 'unauthorized' && <StatusMessage title="Authorised access required"><p>No recommendations can be disclosed in this simulated state.</p></StatusMessage>}
    {(state === 'empty' || (state === 'results' && !visible.length)) && <StatusMessage title="No recommendations to show"><p>This successful empty preview is distinct from a service failure.</p></StatusMessage>}
    {state === 'results' && <div className="grid">{visible.map(item => <article className="card" key={item.id}><span className="badge">{item.status}</span><h2 className="break">{item.id}</h2><p>Semantic position {item.rank} · Synthetic identity</p><h3>{scoreLabel(item.score)}</h3><p className="muted">Rule-based suitability assessment, separate from semantic ordering.</p>{item.scheduleMismatch && <p className="badge warning">Known schedule conflict</p>}{item.locationMismatch && <p className="badge warning">Known location mismatch</p>}<ul className="factor-list">{item.factors.map(factor => <li key={factor.name}><strong>{factor.name}: {factor.score === null ? 'Unknown' : `${factor.score}/100`}</strong>{factor.explanation}</li>)}</ul>{item.missing.length > 0 && <p className="break">Missing information: {item.missing.join(', ')}</p>}<p className="muted">Scores do not establish hiring probability, eligibility or permission to apply.</p></article>)}</div>}
  </>;
}
