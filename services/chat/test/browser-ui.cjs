// Optional real-browser check using a locally installed Chromium/Chrome/Edge.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, dirname } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { startDemo } = require('../demo/server.cjs');

test('browser sends, polls, renders text safely and recovers an uncertain send after reload', {
  skip: !process.env.CHAT_DEMO_BROWSER,
  timeout: 90000,
}, async () => {
  const demo = await startDemo(0);
  const profile = await mkdtemp(join(tmpdir(), 'gigzlk-chat-browser-'));
  let browser, socket;
  try {
    browser = spawn(process.env.CHAT_DEMO_BROWSER, [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
    ], { windowsHide: true, stdio: 'ignore' });
    let launchError;
    browser.on('error', error => { launchError = error; });
    let port;
    for (let i = 0; i < 150; i++) {
      if (launchError) throw launchError;
      try { port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; break; }
      catch { await delay(100); }
    }
    assert.ok(port, 'Browser debugging endpoint started');
    const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    socket = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let serial = 0;
    const pending = new Map();
    socket.onmessage = event => {
      const message = JSON.parse(event.data);
      if (pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
    };
    const command = (method, params) => new Promise((resolve, reject) => {
      const id = ++serial;
      pending.set(id, message => message.error ? reject(new Error(message.error.message)) : resolve(message.result));
      socket.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async expression => {
      const result = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + ': ' + result.exceptionDetails.exception?.description);
      return result.result.value;
    };
    const wait = async expression => {
      for (let i = 0; i < 120; i++) {
        if (await evaluate(expression)) return;
        await delay(100);
      }
      throw new Error('Browser condition timed out: ' + expression);
    };
    await command('Page.navigate', { url: demo.url });
    await wait("document.querySelector('[data-role=worker] [type=submit]')?.disabled === false");
    const text = '<img src=x onerror=alert(1)> Worker demo';
    await evaluate(`document.querySelector('#worker-text').value=${JSON.stringify(text)}; document.querySelector('[data-role=worker] form').requestSubmit()`);
    await wait("document.querySelectorAll('[data-role=publisher] .messages li').length === 1");
    assert.equal(await evaluate("document.querySelector('[data-role=publisher] .messages p').textContent"), text);
    assert.equal(await evaluate("document.querySelectorAll('.messages img').length"), 0);
    // Lose the response after the database accepted the send, then reload the page.
    await evaluate(`window.realFetch=window.fetch; window.fetch=async (...args)=>{const result=await window.realFetch(...args); if(args[1]?.method==='POST' && String(args[0]).endsWith('/messages')){window.fetch=window.realFetch; throw new Error('Simulated lost response')} return result}; document.querySelector('#publisher-text').value='Publisher reply'; document.querySelector('[data-role=publisher] form').requestSubmit()`);
    await wait("document.querySelector('[data-role=publisher] .status').textContent.includes('Send unconfirmed')");
    await command('Page.reload');
    await wait("document.querySelector('[data-role=publisher] .retry')?.hidden === false && document.querySelector('[data-role=publisher] .retry')?.disabled === false");
    await evaluate("document.querySelector('[data-role=publisher] .retry').click()");
    await wait("document.querySelector('[data-role=publisher] .retry').hidden && document.querySelectorAll('[data-role=worker] .messages li').length === 2");
    assert.equal(await evaluate("document.querySelectorAll('[data-role=publisher] .messages li').length"), 2);
    assert.equal(await evaluate("document.querySelector('#publisher-text').value"), '');
  } finally {
    if (socket) socket.close();
    if (browser && browser.exitCode === null) {
      browser.kill();
      await Promise.race([new Promise(resolve => browser.once('exit', resolve)), delay(5000)]);
    }
    await demo.close();
    // Remove only the unique temporary profile created by this test.
    if (dirname(profile) !== tmpdir()) throw new Error('Unexpected browser profile directory');
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
