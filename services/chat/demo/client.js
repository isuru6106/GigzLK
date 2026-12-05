'use strict';
const root = '/internal/v1/chat/conversations';
const connection = document.querySelector('#connection');
async function boot() {
  const configResponse = await fetch('/demo/config', { cache: 'no-store' });
  if (!configResponse.ok) throw new Error('Demo configuration unavailable');
  const config = await configResponse.json();
  async function request(role, path, body) {
    const response = await fetch(root + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + config.tokens[role], 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(6000), cache: 'no-store',
    });
    if (!response.ok) throw new Error('Chat request failed (' + response.status + ')');
    return response.json();
  }
  const { conversationId } = await request('worker', '', { assignmentId: config.assignmentId });
  connection.textContent = 'Demo connected · Worker and publisher share one assignment conversation.';
  for (const panel of document.querySelectorAll('[data-role]')) {
    const role = panel.dataset.role;
    const list = panel.querySelector('.messages');
    const status = panel.querySelector('.status');
    const input = panel.querySelector('textarea');
    const submit = panel.querySelector('[type=submit]');
    const retry = panel.querySelector('.retry');
    const storageKey = 'gigzlk-chat-demo:' + config.assignmentId + ':' + role;
    let cursor = '0', pending, sending = false;
    try { pending = JSON.parse(sessionStorage.getItem(storageKey)); } catch { }
    const path = '/' + conversationId + '/messages';
    function controls() {
      input.disabled = Boolean(pending) || sending;
      submit.disabled = Boolean(pending) || sending;
      retry.hidden = !pending;
      retry.disabled = sending;
      if (pending) input.value = pending.text;
    }
    async function poll() {
      try {
        // Drain all pages before scheduling another poll. Never convert bigint cursors to Number.
        let messages;
        do {
          messages = await request(role, path + '?after=' + cursor);
          for (const message of messages) {
            const item = document.createElement('li');
            if (message.sender_id === 'demo-' + role) item.className = 'mine';
            const label = document.createElement('small');
            label.textContent = (message.sender_id === 'demo-worker' ? 'Worker' : 'Publisher') + ' · ' + new Date(message.created_at).toLocaleTimeString();
            const text = document.createElement('p');
            text.textContent = message.body;
            item.append(label, text); list.append(item);
            cursor = message.sequence;
          }
          if (messages.length) list.scrollTop = list.scrollHeight;
        } while (messages.length === 50);
        if (!pending && !sending) status.textContent = 'Connected · checking for replies every two seconds';
      } catch { status.textContent = 'Connection interrupted. History will reconnect automatically.'; }
      finally { setTimeout(poll, 2000); }
    }
    async function send() {
      if (!pending || sending) return;
      sending = true; controls(); status.textContent = 'Sending…';
      try {
        await request(role, path, pending);
        pending = null;
        try { sessionStorage.removeItem(storageKey); } catch { }
        input.value = ''; status.textContent = 'Message sent';
      } catch { status.textContent = 'Send unconfirmed. Retry the original message to avoid duplicates.'; }
      finally { sending = false; controls(); }
    }
    panel.querySelector('form').addEventListener('submit', event => {
      event.preventDefault();
      if (pending || sending) return;
      const text = input.value;
      if (!text.trim() || [...text].length > 4000 || text.includes('\0')) {
        status.textContent = 'Enter 1–4000 characters without null characters.'; return;
      }
      pending = { requestId: crypto.randomUUID(), text };
      try { sessionStorage.setItem(storageKey, JSON.stringify(pending)); } catch { }
      send();
    });
    retry.addEventListener('click', send);
    controls();
    if (pending) status.textContent = 'An unconfirmed send was restored. Retry the original message.';
    poll();
  }
}
boot().catch(() => { connection.textContent = 'Could not open the demo. Check the server and database, then reload this page.'; });
