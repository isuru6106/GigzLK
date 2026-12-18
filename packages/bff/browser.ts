import { requestSpec, project, strictJson, type Inputs, type Outputs, type Operation } from './service-contracts.ts';
import { isDomain, domainBrowserProject, type DomainInputs } from './owner-contracts.ts';
import { isOwnerAction, actionBrowserPath, actionBrowserProject, type OwnerActionInputs } from './owner-actions.ts';
export type BrowserResult<T> = Readonly<{ kind: 'success'; value: T }> | Readonly<{ kind: 'unavailable' | 'unauthorized' | 'forbidden' | 'pending' | 'invalid' }>;
function browserRoute(operation: Operation, input: Inputs[Operation]) {
  if (isOwnerAction(operation)) return actionBrowserPath(operation, input as OwnerActionInputs[keyof OwnerActionInputs]);
  const spec = requestSpec(operation, input as Inputs[typeof operation]);
  if(operation === 'jobs.list') {
    const params=new URLSearchParams();
    for(const [key,value] of Object.entries(input)) if(value !== undefined) params.set(key,String(value));
    return '/api/v1/jobs'+(params.size?'?'+params:'');
  }
  return spec.path.replace('/internal/v1/marketplace', '/api/v1').replace('/internal/v1/contracts', '/api/v1/contracts').replace('/internal/v1/chat', '/api/v1/chat').replace('/internal/v1/operations', '/api/v1/operations');
}
// No retry, redirects, stale/demo fallback, credential storage or implicit login.
export function createBrowserServices(fetcher: typeof fetch = fetch, timeoutMs = 10000) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 15000) throw Error('Invalid browser deadline');
  const pending = new Set<string>();
  return Object.freeze({
    async call<O extends Operation>(operation: O, input: Inputs[O], signal?: AbortSignal): Promise<BrowserResult<Outputs[O]>> {
      if (operation === 'auth.check') return { kind: 'unavailable' }; // Internal proof transport is NEVER a browser endpoint.
      const snapshot = JSON.parse(JSON.stringify(input)) as Inputs[O], spec = requestSpec(operation, snapshot), path = browserRoute(operation, snapshot);
      const key = `${operation}:${'id' in snapshot ? snapshot.id : 'global'}`, storageKey = 'gigzlk.service.pending.v1:' + key;
      const mutation = spec.method === 'POST';
      const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
      const abort = () => controller.abort(); signal?.addEventListener('abort', abort, { once: true });
      const bounded = <T,>(promise: Promise<T>): Promise<T> => new Promise((resolve, reject) => {
        const stop = () => reject(Error('Deadline')); if (controller.signal.aborted) { stop(); return; }
        controller.signal.addEventListener('abort', stop, { once: true });
        promise.then(value => { controller.signal.removeEventListener('abort', stop); resolve(value); }, error => { controller.signal.removeEventListener('abort', stop); reject(error); });
      });
      const readJson = async (response: Response, maxBytes: number): Promise<unknown> => {
        if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') || !response.body) throw Error('Invalid response');
        const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true }); let bytes = 0, source = '';
        const cancel = () => { void reader.cancel().catch(() => {}); }; controller.signal.addEventListener('abort', cancel, { once: true });
        try { for (;;) { controller.signal.throwIfAborted(); const n = await bounded(reader.read()); if (n.done) break; bytes += n.value.byteLength; if (bytes > maxBytes) throw Error('Response too large'); source += decoder.decode(n.value, { stream: true }); } source += decoder.decode(); }
        finally { controller.signal.removeEventListener('abort', cancel); void reader.cancel().catch(() => {}); reader.releaseLock(); }
        controller.signal.throwIfAborted(); return strictJson(source);
      };
      try {
        if (signal?.aborted) return { kind: 'unavailable' };
        let csrf: string | undefined;
        if (mutation) {
          if (pending.has(key)) return { kind: 'pending' };
          // UI suppression only. The BFF's independently durable operation registry
          // MUST enforce identity across tabs, cleared storage and payload changes.
          if (typeof window !== 'undefined' && window.sessionStorage.getItem(storageKey)) return { kind: 'pending' };
          const context = await bounded(fetcher('/api/v1/client-context', { credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: controller.signal }));
          if (context.status !== 200 || context.redirected) return { kind: context.status === 401 ? 'unauthorized' : context.status === 403 ? 'forbidden' : 'unavailable' };
          const value = await readJson(context, 2048) as { csrfToken?: unknown }; if (!value || Object.keys(value).length !== 1 || typeof value.csrfToken !== 'string' || !value.csrfToken || value.csrfToken.length > 512) return { kind: 'unavailable' };
          csrf = value.csrfToken; pending.add(key);
          if (typeof window !== 'undefined') window.sessionStorage.setItem(storageKey, 'pending');
        }
        const body = mutation ? JSON.stringify(isOwnerAction(operation) ? snapshot : operation === 'payments.approve' ? { idempotencyKey: (snapshot as Inputs['payments.approve']).idempotencyKey } : operation === 'chat.send' ? { requestId: (snapshot as Inputs['chat.send']).requestId, text: (snapshot as Inputs['chat.send']).text } : spec.body) : undefined;
        const response = await bounded(fetcher(path, { method: spec.method, body, credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: controller.signal,
          headers: { accept: 'application/json', ...(mutation ? { 'content-type': 'application/json', 'X-CSRF-Token': csrf! } : {}) } }));
        controller.signal.throwIfAborted();
        if (response.status !== 200 || response.redirected) return { kind: mutation ? 'pending' : response.status === 401 ? 'unauthorized' : response.status === 403 ? 'forbidden' : response.status === 400 ? 'invalid' : 'unavailable' };
        let wire = await readJson(response, 131072);
        const messageWire = (v: unknown) => {
          if (!v || typeof v !== 'object' || Array.isArray(v)) throw Error('Invalid Chat projection');
          const m = v as Record<string, unknown>;
          if (Object.keys(m).some(k => !['sequence','senderId','text','createdAt','deleted'].includes(k))) throw Error('Invalid Chat projection');
          return { sequence: m.sequence, sender_id: m.senderId, body: m.text, created_at: m.createdAt,
            ...(Object.hasOwn(m,'deleted') ? {deleted:m.deleted} : {}) };
        };
        if (operation === 'chat.history') { if (!Array.isArray(wire)) throw Error(); wire = wire.map(messageWire); }
        else if (operation === 'chat.send') wire = messageWire(wire);
        const value = isOwnerAction(operation) ? actionBrowserProject(wire) as Outputs[O] : isDomain(operation) ? domainBrowserProject(operation, wire, snapshot as DomainInputs[keyof DomainInputs]) as Outputs[O] : project(operation, wire, snapshot);
        if (mutation) { pending.delete(key); if (typeof window !== 'undefined') window.sessionStorage.removeItem(storageKey); }
        return { kind: 'success', value };
      } catch { return { kind: mutation && pending.has(key) ? 'pending' : 'unavailable' }; }
      finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
    },
  });
}
