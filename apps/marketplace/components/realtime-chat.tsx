'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createChatRealtime, type RealtimeProfile } from '../lib/realtime/chat';
import type { MessageView } from '../../../packages/bff/service-contracts';
import { useChatCache } from './chat-cache';
import { createBrowserServices } from '../../../packages/bff/browser';
import { recoverChatHistory } from '../lib/chat-history';
export function useChatRealtime(profile: Omit<RealtimeProfile, 'onMessage' | 'onInboxChanged' | 'onHistoryNeeded'> | undefined, conversationId: string) {
  const scope = useMemo(() => Object.freeze({ profile, conversationId }), [profile, conversationId]);
  const cache = useChatCache();
  const [view, setView] = useState({ scope, messages: [] as MessageView[], inboxChanged: false, historyNeeded: false });
  const controller = useMemo(() => {
    const client = createBrowserServices();
    const lifecycle = new AbortController();
    let recovering = false, dirty = false;
    const update = (patch: Partial<Omit<typeof view, 'scope'>>) => setView(previous => ({ ...(previous.scope === scope ? previous : { scope, messages: [], inboxChanged: false, historyNeeded: false }), ...patch }));
    const realtime = createChatRealtime(profile && { ...profile,
      onMessage(id, value) { if (id === conversationId) {
        const message = cache.merge(id, [value])[0];
        setView(previous => ({ scope, messages: [...new Map([...(previous.scope === scope ? previous.messages : []), message].map(item => [item.sequence, item])).values()].slice(-50), inboxChanged: previous.scope === scope && previous.inboxChanged, historyNeeded: previous.scope === scope && previous.historyNeeded }));
      } },
      onInboxChanged() { update({ inboxChanged: true }); }, onHistoryNeeded() {
        update({ historyNeeded: true }); dirty = true;
        if (recovering || !profile || lifecycle.signal.aborted) return;
        recovering = true;
        void (async () => {
          try {
            while (dirty && !lifecycle.signal.aborted) {
              dirty = false;
              const rows = await recoverChatHistory(async after => {
                const result = await client.call('chat.history', { id: conversationId, after });
                if (result.kind !== 'success') throw Error('History unavailable');
                return result.value;
              }, () => { if (lifecycle.signal.aborted) throw Error('Scope changed'); profile.assertCurrent(); });
              const messages = cache.merge(conversationId, rows).slice(-50);
              update({ messages, historyNeeded: dirty });
            }
          } catch { if (!lifecycle.signal.aborted) update({ messages: [], historyNeeded: true }); }
          finally { recovering = false; }
        })();
      } });
    return Object.freeze({ ...realtime, close() { lifecycle.abort(); realtime.close(); } });
  }, [profile, scope, conversationId, cache]);
  useEffect(() => () => controller.close(), [controller]);
  return { controller, ...(view.scope === scope ? view : { messages: [], inboxChanged: false, historyNeeded: false }) };
}
// Normal pages supply no profile. An approved same-origin authenticated gateway
// composition is required; a browser boolean cannot grant server-side admission.
export function RealtimeChat({ profile }: { profile?: Omit<RealtimeProfile, 'onMessage' | 'onInboxChanged' | 'onHistoryNeeded'> }) {
  const [status, setStatus] = useState('Realtime chat is not connected.'), [conversation, setConversation] = useState(''), [pending, setPending] = useState(false), busy = useRef(false);
  const { controller, messages, inboxChanged, historyNeeded } = useChatRealtime(profile, conversation);
  const cache = useChatCache();
  return <section className="stack"><h2>Chat and notification updates</h2><p>Joining requires current membership. A socket acknowledgement is not recipient delivery. Notifications signal inbox changes only.</p>
    <form className="toolbar" onSubmit={async event => { event.preventDefault(); if (busy.current) return; busy.current = true; try { setStatus((await controller.join(conversation)).kind === 'joined' ? 'Conversation joined.' : 'Realtime authority unavailable. Use authorised HTTP history.'); } finally { busy.current = false; } }}>
      <div className="field"><label htmlFor="realtime-conversation">Realtime conversation ID</label><input id="realtime-conversation" pattern="[0-9a-f-]{36}" required value={conversation} onChange={e => setConversation(e.target.value)} disabled={pending} /></div><button className="button" disabled={pending}>Join conversation</button></form>
    <form className="stack card" onSubmit={async event => { event.preventDefault(); if (busy.current || pending) return; const data = new FormData(event.currentTarget); busy.current = true; try { const result = await controller.send(conversation, crypto.randomUUID(), String(data.get('message'))); setPending(result.kind === 'pending'); setStatus(result.kind === 'sent' ? 'Message committed; recipient delivery is separate.' : result.kind === 'pending' ? 'Send outcome pending. Preserve the original request and reconcile; do not resend.' : 'Realtime authority unavailable.'); } finally { busy.current = false; } }}>
      <div className="field"><label htmlFor="realtime-message">Realtime message</label><textarea id="realtime-message" name="message" required maxLength={4000} disabled={pending} /></div><button className="button" disabled={pending}>{pending ? 'Send pending' : 'Send realtime message'}</button></form>
    <p role="status">{status}</p>{historyNeeded && <p>History may have gaps. Use the authorised HTTP history form; this does not reset a pending send.</p>}{inboxChanged && <p role="status">Your notification inbox changed. Authorised inbox content is not yet attached.</p>}
    <ol>{messages.map(value => <li key={value.sequence}>{(cache.read(conversation, value.sequence) ?? value).text === null ? 'Message unavailable' : value.text}</li>)}</ol>
  </section>;
}
