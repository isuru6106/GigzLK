import 'server-only';
import { visit } from 'jsonc-parser';
import type { ListingCancellationDependencies } from './cancel-listing.ts';

export function createMarketplaceCancellationTransport(options: Readonly<{
  origin: string; allowDisposableLoopback?: boolean; fetcher?: typeof fetch;
}>): ListingCancellationDependencies['close'] {
  const origin = new URL(options.origin);
  if (origin.origin !== options.origin || (origin.protocol !== 'https:' && !(options.allowDisposableLoopback === true && origin.protocol === 'http:' &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)))) throw Error('Marketplace transport unavailable');
  const fetcher = options.fetcher ?? fetch;
  return async (command, selection, budget) => {
    try {
      budget.assertCurrent();
      const response = await fetcher(`${origin.origin}/internal/v1/marketplace/jobs/${command.jobId}/close`, {
        method: 'POST', redirect: 'error', cache: 'no-store', credentials: 'omit', signal: budget.signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${selection.accessToken}` },
        body: JSON.stringify({ expectedRevision: command.expectedRevision }),
      });
      if (response.redirected) throw Error('Redirect denied');
      if ([401, 403, 409].includes(response.status)) { void response.body?.cancel().catch(() => {}); return Object.freeze({ status: response.status }); }
      if (response.status !== 200 || !/^application\/json(?:;\s*charset=utf-8)?$/i.test(response.headers.get('content-type') ?? '')) throw Error('Marketplace unconfirmed');
      const reader = response.body?.getReader(); if (!reader) throw Error('Marketplace unconfirmed');
      const abort = () => { void reader.cancel().catch(() => {}); }; budget.signal.addEventListener('abort', abort, { once: true });
      const chunks: Uint8Array[] = []; let size = 0;
      try {
        for (;;) { budget.assertCurrent(); const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > 8192) throw Error('Marketplace response too large'); chunks.push(value); }
        budget.assertCurrent();
        const source = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)), stack: Set<string>[] = [];
        visit(source, { onObjectBegin() { stack.push(new Set()); }, onObjectEnd() { stack.pop(); },
          onObjectProperty(key) { const keys = stack.at(-1)!; if (keys.has(key)) throw Error('Duplicate'); keys.add(key); }, onError() { throw Error('Invalid JSON'); } },
        { disallowComments: true, allowTrailingComma: false });
        return Object.freeze({ status: 200, body: JSON.parse(source) as unknown });
      } finally { budget.signal.removeEventListener('abort', abort); void reader.cancel().catch(() => {}); reader.releaseLock(); }
    } catch { return Object.freeze({ status: 503 }); } // Never infer rollback/retry from transport failure.
  };
}
