import { io, type Socket } from 'socket.io-client';
import { project, uuid, type MessageView } from '../../../../packages/bff/service-contracts.ts';
export const realtimeReadiness = Object.freeze({ uiEnabled: false, handshakeReviewed: false });
export type RealtimeOutcome = Readonly<{ kind: 'joined' | 'sent' | 'pending' | 'unavailable' }>;
export type PendingFlags = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export type RealtimeProfile = Readonly<{
  origin: string; browserOrigin: string; ackMs: number;
  assertCurrent(): void; // Reviewed local context; never replaces server handshake/membership authority.
  readiness: Readonly<{ uiEnabled: boolean; handshakeReviewed: boolean }>;
  flags: PendingFlags; allowDisposableLoopback?: boolean;
  onMessage?(conversationId: string, message: MessageView): void;
  onInboxChanged?(): void; onHistoryNeeded?(): void;
}>;
const exact = (value: unknown, keys: string[]): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
const local = (run: () => void) => { const result: unknown = run(); if (result !== undefined) { if (typeof (result as { then?: unknown })?.then === 'function') void Promise.resolve(result).catch(() => {}); throw Error('Local check required'); } };
// #306 ba5ef7c: default namespace, /socket.io, WebSocket only, no automatic
// reconnect/retry, cookie/proxy handshake only. NO service keys/auth tokens/query.
export function createChatRealtime(input?: RealtimeProfile) {
  const profile = input && Object.freeze({ ...input, readiness: Object.freeze({ ...input.readiness }), assertCurrent: input.assertCurrent.bind(input),
    flags: Object.freeze({ getItem: input.flags.getItem.bind(input.flags), setItem: input.flags.setItem.bind(input.flags), removeItem: input.flags.removeItem.bind(input.flags) }) });
  let socket: Socket | undefined, joined: string | undefined, busy = false, closed = false;
  const seen = new Map<string, MessageView>(); let last: bigint | undefined;
  function current() {
    if (closed || !profile || !profile.readiness.uiEnabled || !profile.readiness.handshakeReviewed) throw Error('Unavailable');
    const url = new URL(profile.origin);
    if (url.origin !== profile.origin || profile.origin !== profile.browserOrigin || (url.protocol !== 'https:' && !(profile.allowDisposableLoopback && url.protocol === 'http:' && url.hostname === '127.0.0.1')) ||
      !Number.isSafeInteger(profile.ackMs) || profile.ackMs < 1 || profile.ackMs > 5000) throw Error('Unavailable');
    local(profile.assertCurrent);
  }
  function stop() { socket?.removeAllListeners(); socket?.disconnect(); socket = undefined; joined = undefined; }
  function message(conversationId: string, raw: unknown) {
    current(); if (conversationId !== joined) throw Error('Wrong conversation');
    const value = project('chat.history', [raw], { id: conversationId })[0], key = conversationId + ':' + value.sequence, previous = seen.get(key);
    if (previous !== undefined) {
      if (previous.senderId !== value.senderId || previous.createdAt !== value.createdAt) throw Error('Sequence conflict');
      // A retained tombstone is monotonic: a delayed original ACK/event cannot restore text.
      if (previous.text === null) return previous;
      if (value.text !== null) { if (previous.text !== value.text) throw Error('Sequence conflict'); return previous; }
      seen.set(key,value); profile?.onMessage?.(conversationId,value); return value;
    }
    const sequence = BigInt(value.sequence); if (last === undefined || sequence !== last + BigInt(1)) profile?.onHistoryNeeded?.();
    last = last === undefined || sequence > last ? sequence : last; seen.set(key, value);
    if (seen.size > 100) {
      const evict=[...seen].find(([,entry])=>entry.text !== null)?.[0];
      if(evict !== undefined) seen.delete(evict);
      else { profile?.onHistoryNeeded?.(); throw Error('Redaction cache requires refresh'); }
    }
    profile?.onMessage?.(conversationId, value); return value;
  }
  return Object.freeze({
    async join(conversationId: string): Promise<RealtimeOutcome> {
      if (busy) return { kind: 'unavailable' }; busy = true;
      try {
        current(); if (!uuid(conversationId)) throw Error('Invalid conversation'); stop(); last = undefined;
        socket = io(profile!.origin, { path: '/socket.io', transports: ['websocket'], withCredentials: true, autoConnect: false, reconnection: false, retries: 0, forceNew: true, timeout: profile!.ackMs });
        const owned = socket;
        owned.on('chat:message', (event: unknown) => { try { if (!exact(event, ['conversationId', 'message']) || event.conversationId !== joined) throw Error('Invalid event'); message(event.conversationId as string, event.message); } catch { stop(); } });
        owned.on('notification:push', (event: unknown) => { try { current(); if (!exact(event, ['notificationId', 'kind']) || !uuid(event.notificationId) || event.kind !== 'INBOX_CHANGED') throw Error('Invalid event'); profile!.onInboxChanged?.(); } catch { stop(); } });
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(Error('Connect timeout')), profile!.ackMs);
          owned.once('connect', () => { clearTimeout(timer); resolve(); }); owned.once('connect_error', () => { clearTimeout(timer); reject(Error('Access unavailable')); }); owned.connect();
        });
        current(); const ack: unknown = await owned.timeout(profile!.ackMs).emitWithAck('chat:join', { conversationId });
        current(); if (!exact(ack, ['ok', 'data']) || ack.ok !== true || !exact(ack.data, ['conversationId']) || ack.data.conversationId !== conversationId || socket !== owned) throw Error('Unconfirmed join');
        joined = conversationId;
        owned.on('disconnect', () => { if (socket === owned) { joined = undefined; profile!.onHistoryNeeded?.(); } });
        // A new admission/join never proves that old moderation events were seen.
        profile!.onHistoryNeeded?.(); return { kind: 'joined' };
      } catch { stop(); return { kind: 'unavailable' }; } finally { busy = false; }
    },
    async send(conversationId: string, requestId: string, text: string): Promise<RealtimeOutcome> {
      if (busy) return { kind: 'pending' }; busy = true; let dispatched = false;
      try {
        current(); if (!socket?.connected || joined !== conversationId || !uuid(requestId) || !text.trim() || [...text].length > 4000 || text.includes(String.fromCharCode(0))) throw Error('Unavailable');
        const key = 'gigzlk.chat.pending.v1:' + conversationId;
        if (profile!.flags.getItem(key)) return { kind: 'pending' };
        // Non-secret original selectors only, never text/credentials. Retain them
        // across reload for independently authorized recovery; absence of an ACK
        // never permits a new request ID or automatic resend.
        profile!.flags.setItem(key, JSON.stringify({ conversationId, requestId })); dispatched = true;
        const ack: unknown = await socket.timeout(profile!.ackMs).emitWithAck('chat:message', { conversationId, requestId, text });
        current(); if (!exact(ack, ['ok', 'data']) || ack.ok !== true) throw Error('Uncertain send'); message(conversationId, ack.data);
        profile!.flags.removeItem(key); return { kind: 'sent' };
      } catch { stop(); return { kind: dispatched ? 'pending' : 'unavailable' }; } finally { busy = false; }
    },
    close() { closed = true; stop(); },
  });
}
