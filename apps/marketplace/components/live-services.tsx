'use client';
import { useRef, useState } from 'react';
import Link from 'next/link';
import { createBrowserServices, type BrowserResult } from '../../../packages/bff/browser';
import type { Inputs, Outputs, Operation, JobView, PaymentView, MessageView } from '../../../packages/bff/service-contracts';
import { useChatCache } from './chat-cache';
const labels = { unavailable: 'Service unavailable. No sample data has been substituted.', unauthorized: 'Sign in is required. Existing recovery lockout remains in place.', forbidden: 'You do not have access to this operation.', pending: 'Verification pending. Do not submit again; the original operation must be reconciled.', invalid: 'Check the supplied information.' };
function JobCard({ job }: { job: JobView }) { return <article className="card"><span className="badge">{job.state}</span><h3>{job.title}</h3><p>{job.description}</p><p>Budget: {job.budgetMinor} minor units · Revision {job.revision}</p><Link className="button secondary" href={`/jobs/${job.id}`}>View listing</Link></article>; }
function Result({ result, operation, conversation = '' }: { result?: BrowserResult<Outputs[Operation]>; operation: Operation; conversation?: string }) {
  const chatCache = useChatCache();
  if (!result) return null;
  if (result.kind !== 'success') return <p role="status" className="notice">{labels[result.kind]}</p>;
  const value = result.value;
  if (operation === 'jobs.list') { const { items } = value as Outputs['jobs.list']; return items.length ? <div className="grid">{items.map(job => <JobCard key={job.id} job={job} />)}</div> : <p role="status">No open listings match this search.</p>; }
  if (operation === 'jobs.read' || operation === 'jobs.publish') return <JobCard job={value as JobView} />;
  if (operation === 'jobs.apply') return <p role="status">Application recorded: {(value as Outputs['jobs.apply']).state}. This does not confirm an offer or contract.</p>;
  if (operation.startsWith('payments.')) { const v = value as PaymentView; return <section className="card"><h3>Payment status</h3><p>{v.grossMinor} minor units · {v.currency}</p><p>{v.holdActive ? 'On hold' : 'No active hold'}</p><p>{v.approvedAt ? 'Work approval recorded' : 'Approval not recorded'}</p><p>{v.releasedAt ? 'Internal release recorded; external payout is separate.' : 'Release not recorded'}</p></section>; }
  if (operation === 'contracts.assignment') { const v = value as Outputs['contracts.assignment']; return <p role="status">Contract accepted · Revision {v.acceptedContractRevision}. Current assignment revision {v.revision}.</p>; }
  if (operation === 'chat.open') return <p role="status" className="break">Conversation: {(value as Outputs['chat.open']).conversationId}</p>;
  const messages = operation === 'chat.history' ? value as MessageView[] : [value as MessageView];
  return messages.length ? <ol className="stack">{messages.map(v => <li className="card" key={v.sequence}><p>{(chatCache.read(conversation, v.sequence) ?? v).text === null ? 'Message unavailable' : v.text}</p><time>{v.createdAt}</time></li>)}</ol> : <p role="status">No messages in this page.</p>;
}
export function LiveJobs() {
  const client = useRef(createBrowserServices()), [result, setResult] = useState<BrowserResult<Outputs['jobs.list']>>(), [loading, setLoading] = useState(false);
  return <section className="stack" aria-labelledby="live-jobs-title"><h2 id="live-jobs-title">Current opportunities</h2><form className="toolbar" onSubmit={async event => {
    event.preventDefault(); if (loading) return; const data = new FormData(event.currentTarget); setLoading(true);
    try { const q = String(data.get('q') ?? '').trim(); setResult(await client.current.call('jobs.list', { ...(q ? { q } : {}), limit: 20 })); } finally { setLoading(false); }
  }}><div className="field"><label htmlFor="live-job-search">Search current listings</label><input id="live-job-search" name="q" maxLength={120} /></div><button className="button" disabled={loading}>{loading ? 'Loading listings…' : 'Load current listings'}</button></form><Result result={result} operation="jobs.list" /><p className="muted">Read-only listing availability depends on the configured BFF composition. Preview opportunities are separate from these results.</p></section>;
}
const operations: [Operation, string][] = [['jobs.publish', 'Publish a listing'], ['jobs.apply', 'Apply to a listing'], ['contracts.assignment', 'Read an assignment'], ['payments.read', 'Read a payment'], ['payments.approve', 'Approve completed work'], ['chat.open', 'Open assignment conversation'], ['chat.history', 'Read messages'], ['chat.send', 'Send a message']];
export function ServiceWorkspace({ initialOperation = 'contracts.assignment', resourceId = '' }: { initialOperation?: Operation; resourceId?: string }) {
  const client = useRef(createBrowserServices()), [operation, setOperation] = useState<Operation>(initialOperation), [result, setResult] = useState<BrowserResult<Outputs[Operation]>>(), [loading, setLoading] = useState(false);
  const chatCache = useChatCache(), [conversation, setConversation] = useState('');
  const mutation = !['contracts.assignment', 'payments.read', 'chat.history'].includes(operation), locked = mutation && result?.kind === 'pending';
  return <section className="stack"><h2>Service workspace</h2><p>A listing, assignment, payment or conversation reference alone grants no access.</p>
    <div className="field"><label htmlFor="service-operation">Action</label><select id="service-operation" value={operation} disabled={loading || locked} onChange={e => { setOperation(e.target.value as Operation); setResult(undefined); }}>{operations.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></div>
    <form key={operation} className="stack card" onSubmit={async event => {
      event.preventDefault(); if (loading || locked) return; const data = new FormData(event.currentTarget), id = String(data.get('id') ?? '').trim(); let input: Inputs[Operation];
      if (operation === 'jobs.publish') input = { requestId: crypto.randomUUID(), title: String(data.get('title')), description: String(data.get('description')), budgetMinor: Number(data.get('budgetMinor')) };
      else if (operation === 'jobs.apply') input = { id, message: String(data.get('text')) };
      else if (operation === 'chat.open') input = { assignmentId: id };
      else if (operation === 'chat.send') input = { id, requestId: crypto.randomUUID(), text: String(data.get('text')) };
      else if (operation === 'payments.approve') input = { id, idempotencyKey: crypto.randomUUID() };
      else input = { id };
      setLoading(true); setResult(undefined); setConversation(id); try { const response = await client.current.call(operation, input);
        if (response.kind === 'success' && (operation === 'chat.history' || operation === 'chat.send')) {
          try {
            const merged = chatCache.merge(id, operation === 'chat.history' ? response.value as MessageView[] : [response.value as MessageView]);
            setResult({ kind: 'success', value: operation === 'chat.history' ? merged : merged[0] });
          } catch { setResult({ kind: operation === 'chat.send' ? 'pending' : 'unavailable' }); }
        } else setResult(response);
      } catch { setResult({ kind: 'invalid' }); } finally { setLoading(false); }
    }}>
      {operation !== 'jobs.publish' && <div className="field"><label htmlFor="service-reference">{operation.startsWith('chat.') && operation !== 'chat.open' ? 'Conversation ID' : operation.startsWith('payments.') ? 'Payment ID' : operation.startsWith('jobs.') ? 'Listing ID' : 'Assignment ID'}</label><input id="service-reference" name="id" required defaultValue={resourceId} pattern="[0-9a-f-]{36}" disabled={locked} /></div>}
      {operation === 'jobs.publish' && <><div className="field"><label htmlFor="listing-title">Title</label><input id="listing-title" name="title" required maxLength={120} /></div><div className="field"><label htmlFor="listing-description">Description</label><textarea id="listing-description" name="description" required maxLength={4000} /></div><div className="field"><label htmlFor="listing-budget">Budget in minor units</label><input id="listing-budget" name="budgetMinor" type="number" min={1} max={2147483647} required /></div></>}
      {(operation === 'jobs.apply' || operation === 'chat.send') && <div className="field"><label htmlFor="service-message">{operation === 'jobs.apply' ? 'Application message' : 'Message'}</label><textarea id="service-message" name="text" required maxLength={operation === 'jobs.apply' ? 2000 : 4000} disabled={locked} /></div>}
      {operation === 'payments.approve' && <label className="check"><input type="checkbox" required disabled={locked} />I confirm the work is complete. Approval is separate from payout.</label>}
      <button className="button" disabled={loading || locked}>{loading ? 'Checking…' : locked ? 'Recovery pending' : 'Continue'}</button>
    </form><Result result={result} operation={operation} conversation={conversation} /><p className="muted">If a request is pending, do not submit it again. Check its original service record through an authorised read.</p>
  </section>;
}
export function LiveJobDetail({ id }: { id: string }) {
  const client = useRef(createBrowserServices()), [result, setResult] = useState<BrowserResult<JobView>>();
  return <div className="stack"><h1>Listing details</h1><button className="button" onClick={async () => setResult(await client.current.call('jobs.read', { id }))}>Load listing details</button><Result result={result} operation="jobs.read" /><ServiceWorkspace initialOperation="jobs.apply" resourceId={id} /></div>;
}
