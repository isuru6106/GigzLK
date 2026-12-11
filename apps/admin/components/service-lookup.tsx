'use client';
import { useRef, useState } from 'react';
import { createBrowserServices } from '../../../packages/bff/browser';
export function ServiceLookup() {
  const client = useRef(createBrowserServices()), [status, setStatus] = useState('No authorised records loaded.'), [busy, setBusy] = useState(false);
  return <section className="card stack"><h2>Authorised service lookup</h2><p>Requires separate Admin custody, MFA and service-specific Admin permission. Marketplace credentials are never reused.</p><form className="stack" onSubmit={async event => {
    event.preventDefault(); if (busy) return; setBusy(true); const data = new FormData(event.currentTarget);
    try { const result = await client.current.call('contracts.assignment', { id: String(data.get('assignmentId')).trim() });
      setStatus(result.kind === 'success' ? `Accepted contract revision ${result.value.acceptedContractRevision}; assignment revision ${result.value.revision}.` : result.kind === 'unauthorized' ? 'Admin sign-in required.' : result.kind === 'forbidden' ? 'Admin permission denied.' : 'Service unavailable. No records have been disclosed.');
    } catch { setStatus('Check the assignment reference.'); } finally { setBusy(false); }
  }}><label htmlFor="admin-assignment">Assignment ID</label><input id="admin-assignment" name="assignmentId" required pattern="[0-9a-f-]{36}" /><button className="button" disabled={busy}>{busy ? 'Checking…' : 'Look up assignment'}</button></form><p role="status">{status}</p></section>;
}
