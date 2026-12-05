const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { get } = require('node:http');
const { startDemo } = require('../demo/server.cjs');

test('isolated browser host uses real Chat HTTP operations and rejects external origins', async () => {
  const demo = await startDemo(0);
  try {
    const page = await fetch(demo.url);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Isolated demonstration/);
    assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
    assert.equal(page.headers.get('cache-control'), 'no-store');
    for (const asset of ['/demo.js', '/demo.css']) assert.equal((await fetch(demo.url + asset)).status, 200);
    const configResponse = await fetch(demo.url + '/demo/config');
    const config = await configResponse.json();
    assert.equal(configResponse.headers.get('cache-control'), 'no-store');
    assert.notEqual(config.tokens.worker, config.tokens.publisher);
    const root = demo.url + '/internal/v1/chat/conversations';
    const call = (url, token, body, extra = {}) => fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...extra },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    assert.equal((await fetch(demo.url + '/demo/config', { headers: { Origin: 'https://outside.invalid' } })).status, 403);
    const wrongHostStatus = await new Promise((resolve, reject) => {
      get(demo.url + '/demo/config', { headers: { Host: 'outside.invalid' } }, response => {
        response.resume(); resolve(response.statusCode);
      }).on('error', reject);
    });
    assert.equal(wrongHostStatus, 403);
    assert.equal((await call(root, 'wrong-token', { assignmentId: config.assignmentId })).status, 403);
    assert.equal((await call(root, config.tokens.worker, { assignmentId: 'other-assignment' })).status, 403);
    const opened = await call(root, config.tokens.worker, { assignmentId: config.assignmentId });
    assert.equal(opened.status, 201);
    const path = root + '/' + (await opened.json()).conversationId + '/messages';
    const body = { requestId: randomUUID(), text: '<img src=x onerror=alert(1)> Demo text' };
    assert.equal((await call(path, config.tokens.worker, body, { Origin: 'https://outside.invalid' })).status, 403);
    const sent = await call(path, config.tokens.worker, body);
    assert.equal(sent.status, 201);
    const original = await sent.json();
    assert.deepEqual(await (await call(path, config.tokens.worker, body)).json(), original);
    assert.equal((await call(path, config.tokens.worker, { ...body, text: 'Changed' })).status, 409);
    const history = await (await call(path, config.tokens.publisher)).json();
    assert.equal(history.length, 1);
    assert.equal(history[0].body, body.text);
    assert.equal((await call(path, 'outsider')).status, 403);
    assert.deepEqual(await (await call(path + '?after=' + original.sequence, config.tokens.publisher)).json(), []);
  } finally { await demo.close(); }
});
