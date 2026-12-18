require('reflect-metadata');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { Pool } = require('pg');
const { NestFactory } = require('@nestjs/core');
const { ForbiddenException } = require('@nestjs/common');
const { ChatHttpModule } = require('../dist/chat-http.module.js');

async function startDemo(port = 3013) {
  const url = new URL(process.env.CHAT_TEST_DATABASE_URL);
  if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/gigzlk_chat')
    throw new Error('Demo requires the local gigzlk_chat database');
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid demo port');
  const schema = 'chat_browser_' + randomUUID().replaceAll('-', '');
  const assignmentId = 'synthetic-browser-' + randomUUID();
  const tokens = { worker: randomUUID(), publisher: randomUUID() };
  const admin = new Pool({ connectionString: url.toString() });
  admin.on('error', () => console.error('Demo database unavailable'));
  let pool, app, created = false, closing;
  const close = () => closing ??= (async () => {
    try { if (app) await app.close(); }
    finally {
      try { if (pool) await pool.end(); }
      finally {
        try { if (created) await admin.query('DROP SCHEMA "' + schema + '" CASCADE'); }
        finally { await admin.end(); }
      }
    }
  })();
  try {
    await admin.query('CREATE SCHEMA "' + schema + '"');
    created = true;
    url.searchParams.set('options', '-c search_path=' + schema);
    pool = new Pool({ connectionString: url.toString(), connectionTimeoutMillis: 2000 });
    pool.on('error', () => console.error('Demo database unavailable'));
    await pool.query(readFileSync(join(__dirname, '../migrations/001_chat.sql'), 'utf8'));
    await pool.query(readFileSync(join(__dirname, '../migrations/002_read_and_moderation.sql'), 'utf8'));
    await pool.query(readFileSync(join(__dirname, '../migrations/003_redaction_handoff.sql'), "utf8"));
    app = await NestFactory.create(ChatHttpModule.withOptions(pool, {
      forRequest(request) {
        const role = Object.keys(tokens).find(key => request.headers.authorization === 'Bearer ' + tokens[key]);
        return {
          async verify() {
            if (!role) throw new ForbiddenException('Demo credentials required');
            return { serviceId: 'synthetic-browser', accountId: 'demo-' + role };
          },
          async requireConversation(principal, id) {
            if (id !== assignmentId) throw new ForbiddenException('Demo assignment required');
            return { assignmentId, workerId: 'demo-worker', publisherId: 'demo-publisher' };
          },
        };
      },
    }), { logger: false });
    const assets = new Map([
      ['/', ['text/html; charset=utf-8', readFileSync(join(__dirname, 'index.html'))]],
      ['/demo.js', ['text/javascript; charset=utf-8', readFileSync(join(__dirname, 'client.js'))]],
      ['/demo.css', ['text/css; charset=utf-8', readFileSync(join(__dirname, 'style.css'))]],
    ]);
    let origin;
    app.use((req, res, next) => {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
      if (req.headers.host !== new URL(origin).host || (req.headers.origin && req.headers.origin !== origin)) {
        res.status(403).end(); return;
      }
      if (req.method === 'GET' && req.url === '/demo/config') {
        res.json({ assignmentId, tokens }); return;
      }
      const asset = req.method === 'GET' && assets.get(req.url);
      if (asset) { res.type(asset[0]).send(asset[1]); return; }
      next();
    });
    // Set the allowed origin before any request can be handled.
    await app.listen(port, '127.0.0.1');
    origin = await app.getUrl();
    return { url: origin, close };
  } catch (error) { await close(); throw error; }
}

module.exports = { startDemo };
if (require.main === module) {
  startDemo(Number(process.env.CHAT_DEMO_PORT ?? 3013)).then(demo => {
    console.log('ISOLATED CHAT DEMO — synthetic participants; no live Auth or assignment integration.');
    console.log('Open ' + demo.url + ' in your browser. Messages are removed when this demo closes.');
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
      demo.close().then(() => { process.exitCode = 0; }).catch(() => {
        console.error('Demo cleanup failed'); process.exitCode = 1;
      });
    });
  }).catch(() => { console.error('Chat browser demo failed'); process.exitCode = 1; });
}
