'use client';
import { useRef, useState } from 'react';
import { createBrowserServices, type BrowserResult } from '../../../packages/bff/browser';
import type { OwnerAction, OwnerActionInputs } from '../../../packages/bff/owner-actions';
import type { DomainSummary } from '../../../packages/bff/owner-contracts';
export function DomainActions() {
  const client = useRef(createBrowserServices()), [operation, setOperation] = useState<OwnerAction>('learning.enrol'), [result, setResult] = useState<BrowserResult<DomainSummary>>(), [busy, setBusy] = useState(false);
  const locked = result?.kind === 'pending', learning = operation.startsWith('learning.'), crew = operation.startsWith('crew.');
  return <section className="stack"><h2>Learning and crew participation</h2><p>Enrolment and lesson acknowledgement are self-reported progress. Crew membership requires consent and does not assign a shift. A dispute does not execute a Payment decision.</p>
    <form className="stack card" key={operation} onSubmit={async event => {
      event.preventDefault(); if (busy || locked) return; const data = new FormData(event.currentTarget), reference = String(data.get('resource')).trim(), operationId = crypto.randomUUID(); let input: OwnerActionInputs[OwnerAction];
      if (operation === 'learning.enrol') input = { operationId, courseId: reference, publishedRevision: Number(data.get('revision')) };
      else if (operation === 'learning.acknowledge') input = { operationId, courseId: reference, expectedRevision: Number(data.get('revision')), lessonId: String(data.get('lessonId')).trim() };
      else if (operation === 'crew.create') input = { operationId, crewId: crypto.randomUUID(), name: String(data.get('text')) };
      else if (operation === 'crew.join') input = { operationId, crewId: reference };
      else input = { operationId, correlationId: crypto.randomUUID(), assignmentId: reference, reasonCode: String(data.get('reasonCode')), description: String(data.get('text')) };
      setBusy(true); try { setResult(await client.current.call(operation, input)); } catch { setResult({ kind: 'invalid' }); } finally { setBusy(false); }
    }}><div className="field"><label htmlFor="participation-action">Participation action</label><select id="participation-action" value={operation} disabled={busy || locked} onChange={e => { setOperation(e.target.value as OwnerAction); setResult(undefined); }}><option value="learning.enrol">Enrol in a course</option><option value="learning.acknowledge">Acknowledge a lesson</option><option value="crew.create">Create a crew</option><option value="crew.join">Join an invited crew</option><option value="disputes.open">Open an assignment dispute</option></select></div>
      {operation !== 'crew.create' && <div className="field"><label htmlFor="participation-resource">{learning ? 'Course ID' : crew ? 'Crew ID' : 'Dispute assignment ID'}</label><input id="participation-resource" name="resource" required maxLength={200} disabled={locked} /></div>}
      {learning && <div className="field"><label htmlFor="participation-revision">{operation === 'learning.enrol' ? 'Published course revision' : 'Expected progress revision'}</label><input id="participation-revision" name="revision" type="number" min={1} max={2147483646} required disabled={locked} /></div>}
      {operation === 'learning.acknowledge' && <div className="field"><label htmlFor="participation-lesson">Lesson ID</label><input id="participation-lesson" name="lessonId" required disabled={locked} /></div>}
      {operation === 'disputes.open' && <div className="field"><label htmlFor="dispute-reason">Reason code</label><input id="dispute-reason" name="reasonCode" maxLength={100} required disabled={locked} /></div>}
      {(operation === 'crew.create' || operation === 'disputes.open') && <div className="field"><label htmlFor="participation-text">{crew ? 'Crew name' : 'Dispute description'}</label><textarea id="participation-text" name="text" required maxLength={crew ? 200 : 4000} disabled={locked} /></div>}
      <button className="button" disabled={busy || locked}>{locked ? 'Participation recovery pending' : busy ? 'Submitting…' : 'Submit participation request'}</button></form>
    {result && <p role="status">{result.kind === 'success' ? `${result.value.state} · Version ${result.value.revision}. This confirms the local service record only.` : result.kind === 'pending' ? 'Original participation request pending. Do not replace or resend it.' : result.kind === 'unauthorized' ? 'Current sign-in is required.' : result.kind === 'forbidden' ? 'Participation permission denied.' : result.kind === 'invalid' ? 'Check the participation fields.' : 'Participation service unavailable.'}</p>}
  </section>;
}
