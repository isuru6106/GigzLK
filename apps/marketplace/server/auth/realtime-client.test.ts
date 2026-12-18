import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { Server } from 'socket.io';
import { createChatRealtime, type RealtimeProfile } from '../../lib/realtime/chat.ts';
const id = randomUUID(), sender = 'owner-opaque-account';
async function fixture(mode = 'success') {
  const http = createServer(), io = new Server(http, { transports: ['websocket'] });
  let sends = 0, connections = 0, valid = true; const flags = new Map<string, string>(), messages: (string | null)[] = []; let invalidations = 0, gaps = 0;
  io.on('connection', socket => {
    connections++;
    socket.on('chat:join', (input, ack) => { assert.deepEqual(input, { conversationId: id }); ack(mode === 'denied' ? { ok: false, code: 'SOCKET_ACCESS_DENIED' } : { ok: true, data: input }); });
    socket.on('chat:message', (input, ack) => {
      sends++; assert.equal(input.conversationId, id); assert.ok(input.requestId); assert.equal(input.text, 'Hello');
      const message = { sequence: '1', sender_id: sender, body: 'Hello', created_at: '2026-12-11T00:00:00.000Z' };
      if (mode === 'lost') return;
      socket.emit('chat:message', { conversationId: id, message }); socket.emit('chat:message', { conversationId: id, message });
      socket.emit('notification:push', { notificationId: randomUUID(), kind: 'INBOX_CHANGED' }); ack({ ok: true, data: message });
    });
  });
  await new Promise<void>(done => http.listen(0, '127.0.0.1', done)); const origin = 'http://127.0.0.1:' + (http.address() as { port: number }).port;
  const profile: RealtimeProfile = { origin, browserOrigin: origin, ackMs: 500, allowDisposableLoopback: true, readiness: { uiEnabled: true, handshakeReviewed: true }, assertCurrent() { if (!valid) throw Error('Revoked'); },
    flags: { getItem: key => flags.get(key) ?? null, setItem(key, value) { flags.set(key, value); }, removeItem(key) { flags.delete(key); } }, onMessage(_id, m) { messages.push(m.text); }, onInboxChanged() { invalidations++; }, onHistoryNeeded() { gaps++; } };
  const client = createChatRealtime(profile);
  return { profile, client, flags, messages, sends: () => sends, connections: () => connections, invalidations: () => invalidations, gaps: () => gaps, revoke() { valid = false; }, async close() { client.close(); await io.close(); if (http.listening) await new Promise<void>(done => http.close(() => done())); } };
}
test('real Socket.IO client uses acknowledged canonical events, deduplicates delivery and treats notification as invalidation only', async () => {
  const f = await fixture();
  try { assert.equal((await f.client.join(id)).kind, 'joined'); assert.equal((await f.client.send(id, randomUUID(), 'Hello')).kind, 'sent');
    await new Promise(resolve => setTimeout(resolve, 10)); assert.deepEqual(f.messages, ['Hello']); assert.equal(f.invalidations(), 1); assert.equal(f.gaps(), 2) /* join refresh plus first sequence */; assert.equal(f.flags.size, 0); assert.equal(f.sends(), 1);
  } finally { await f.close(); }
});
test('lost Socket.IO ACK persists pending lock across a new controller and changed request ID without retry', async () => {
  const f = await fixture('lost'); let next: ReturnType<typeof createChatRealtime> | undefined;
  try { const requestId = randomUUID(); assert.equal((await f.client.join(id)).kind, 'joined'); assert.equal((await f.client.send(id, requestId, 'Hello')).kind, 'pending'); assert.equal(f.flags.size, 1);
    assert.deepEqual(JSON.parse([...f.flags.values()][0]), { conversationId: id, requestId }); assert.ok(![...f.flags.values()][0].includes('Hello'));
    next = createChatRealtime(f.profile); assert.equal((await next.join(id)).kind, 'joined'); assert.equal((await next.send(id, randomUUID(), 'Hello')).kind, 'pending'); assert.equal(f.sends(), 1);
    await new Promise(resolve => setTimeout(resolve, 20)); assert.equal(f.connections(), 2);
  } finally { next?.close(); await f.close(); }
});
test('socket denial never reconnects automatically and local revocation prevents another send', async () => {
  const f = await fixture('denied'); try { assert.equal((await f.client.join(id)).kind, 'unavailable'); await new Promise(resolve => setTimeout(resolve, 30)); assert.equal(f.connections(), 1); } finally { await f.close(); }
  const current = await fixture(); try { assert.equal((await current.client.join(id)).kind, 'joined'); current.revoke(); assert.equal((await current.client.send(id, randomUUID(), 'Hello')).kind, 'unavailable'); assert.equal(current.sends(), 0); } finally { await current.close(); }
});
test('unconfigured sockets remain default-denying and require no browser/service credential', async () => {
  const client = createChatRealtime(); assert.equal((await client.join(id)).kind, 'unavailable'); assert.equal((await client.send(id, randomUUID(), 'Hello')).kind, 'unavailable'); client.close();
});
