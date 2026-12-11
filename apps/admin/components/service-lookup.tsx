'use client';
import { useRef, useState } from 'react';
import { createBrowserServices } from '../../../packages/bff/browser';
export function ServiceLookup() {
  const client = useRef(createBrowserServices()), [status, setStatus] = useState('No authorised records loaded.'), [busy, setBusy] = useState(false), [operation, setOperation] = useState<'contracts.assignment' | 'disputes.read' | 'disputes.history'>('contracts.assignment');
  return <section className="card stack"><h2>Authorised service lookup</h2><p>Requires separate Admin custody, MFA and service-specific Admin permission. Marketplace credentials are never reused.</p><form className="stack" onSubmit={async event => {
    event.preventDefault(); if (busy) return; setBusy(true); const data = new FormData(event.currentTarget);
    try { const result = await client.current.call(operation, { id: String(data.get('assignmentId')).trim() });
      setStatus(result.kind === 'success' ? Array.isArray(result.value) ? `${result.value.length} authorised history entries. Private notes are excluded.` : 'acceptedContractRevision' in result.value ? `Accepted contract revision ${result.value.acceptedContractRevision}; assignment revision ${result.value.revision}.` : `${result.value.state}; version ${result.value.revision}. Decisions and Payment execution remain separate.` : result.kind === 'unauthorized' ? 'Admin sign-in required.' : result.kind === 'forbidden' ? 'Admin permission denied.' : 'Service unavailable. No records have been disclosed.');
    } catch { setStatus('Check the assignment reference.'); } finally { setBusy(false); }
  }}><label htmlFor="admin-operation">Record type</label><select id="admin-operation" value={operation} onChange={e => setOperation(e.target.value as typeof operation)}><option value="contracts.assignment">Assignment</option><option value="disputes.read">Dispute summary</option><option value="disputes.history">Dispute history</option></select><label htmlFor="admin-assignment">{operation === 'contracts.assignment' ? 'Assignment ID' : 'Case ID'}</label><input id="admin-assignment" name="assignmentId" required pattern="[0-9a-f-]{36}" /><button className="button" disabled={busy}>{busy ? 'Checking…' : operation === 'contracts.assignment' ? 'Look up assignment' : 'Look up dispute'}</button></form><p role="status">{status}</p></section>;
}
