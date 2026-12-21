// Actual Nginx/TLS transport with an explicitly synthetic private Next upstream.
// Proves proxy boundaries, not accepting Auth/custody or production readiness.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const https = require('node:https');
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

test('local HTTPS HMR uses a validated TLS websocket and exact Origin', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigzlk-hmr-'));
  const name = 'gigzlk-hmr-' + process.pid, upstream = name + '-upstream';
  let networkCreated = false;
  try {
    const certs = path.join(dir, 'certs'); fs.mkdirSync(certs);
    execFileSync(process.execPath, [path.join(__dirname, 'generate-dev-certs.cjs'), certs], { stdio: ['ignore', 'pipe', 'pipe'] });
    const ca = fs.readFileSync(path.join(certs, 'ca.crt'));
    const mock = path.join(dir, 'upstream.cjs');
    fs.writeFileSync(mock, `
const http=require('node:http'),crypto=require('node:crypto');
let upgrades=0,lastUpgrade,lastHttp;
const server=http.createServer((req,res)=>{
 if(req.url!=='/observed')lastHttp={url:req.url,headers:req.headers};
 res.setHeader('Content-Type','application/json');res.end(JSON.stringify({upgrades,lastUpgrade,lastHttp}));
});
server.on('upgrade',(req,socket)=>{
 upgrades++;lastUpgrade={url:req.url,headers:req.headers};
 const accept=crypto.createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
 socket.end('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: '+accept+'\\r\\n\\r\\n');
});server.listen(8080,'0.0.0.0');
`);
    const config = fs.readFileSync(path.join(__dirname, 'nginx.business-https-local.conf'), 'utf8')
      .replaceAll('host.docker.internal:3000', 'hmr-upstream:8080')
      .replaceAll('host.docker.internal:3015', 'hmr-upstream:8080');
    const file = path.join(dir, 'nginx.conf'); fs.writeFileSync(file, config);
    // Unpublished upstream; only the gateway's ephemeral loopback TLS port is exposed.
    docker('network', 'create', name); networkCreated = true;
    docker('run', '-d', '--name', upstream, '--network', name, '--network-alias', 'hmr-upstream', '--user', 'node', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--mount', `type=bind,src=${mock},dst=/upstream.cjs,readonly`, 'node:24-bookworm-slim', 'node', '/upstream.cjs');
    docker('run', '-d', '--name', name, '--network', name, '-p', '127.0.0.1::8443', '--mount', `type=bind,src=${file},dst=/etc/nginx/nginx.conf,readonly`, '--mount', `type=bind,src=${path.join(certs, 'gateway.crt')},dst=/run/secrets/gateway_certificate,readonly`, '--mount', `type=bind,src=${path.join(certs, 'gateway.key')},dst=/run/secrets/gateway_private_key,readonly`, 'nginx:1.29-alpine');
    docker('exec', name, 'nginx', '-t');
    const port = Number(docker('port', name, '8443/tcp').split(':').at(-1));
    const request = ({ pathname = '/_next/hmr?id=synthetic-development-session', method = 'GET', headers = {}, websocket = true, trust = true } = {}) => new Promise((resolve, reject) => {
      const req = https.request({ hostname: '127.0.0.1', servername: 'localhost', port, path: pathname, method, ...(trust ? { ca } : {}), headers: { Origin: 'https://localhost:18444', ...(websocket ? { Upgrade: 'websocket', Connection: 'Upgrade', 'Sec-WebSocket-Key': Buffer.alloc(16, 1).toString('base64'), 'Sec-WebSocket-Version': '13' } : {}), ...headers } });
      req.setTimeout(5000, () => req.destroy(Error('Owned HMR handshake deadline')));
      req.on('upgrade', (res, socket) => { socket.destroy(); resolve(res.statusCode); });
      req.on('response', res => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
      req.on('error', reject); req.end();
    });
    const observed = () => JSON.parse(docker('exec', upstream, 'node', '-e', "fetch('http://127.0.0.1:8080/observed').then(r=>r.text()).then(console.log)"));
    let ready = false;
    for (let i = 0; i < 30; i++) {
      try { if (await request({ pathname: '/register', websocket: false }) === 200) { ready = true; break; } }
      catch { /* Owned containers may still be starting. */ }
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    assert.ok(ready, 'owned TLS gateway readiness');
    await t.test('Learning proxy forwards only exact summary/progress GETs and strips forged authority', async () => {
      const id='12345678-1234-1234-1234-123456789abc';
      for (const suffix of ['', '/progress']) {
        const pathname='/api/v1/learning/courses/'+id+suffix;
        assert.equal(await request({pathname,websocket:false,headers:{Cookie:'gigzlk-session=synthetic',Authorization:'Bearer forged','X-User-Id':'foreign'}}),200);
        const actual=observed().lastHttp;
        assert.equal(actual.url,pathname);assert.equal(actual.headers.cookie,'gigzlk-session=synthetic');
        assert.equal(actual.headers.authorization,undefined);assert.equal(actual.headers['x-user-id'],undefined);
      }
      for(const pathname of ['/api/v1/learning/courses','/api/v1/learning/badges/'+id,'/api/v1/learning/courses/'+id+'/lessons','/api/v1/learning/courses/'+id+'/progress/extra'])
        assert.equal(await request({pathname,websocket:false}),404);
      for(const method of ['POST','PATCH','DELETE','HEAD'])
        assert.equal(await request({pathname:'/api/v1/learning/courses/'+id,method,websocket:false}),404);
    });
    await t.test('exact HMR Upgrade works and strips cookies, tokens and forged identity', async () => {
      assert.equal(await request({ headers: { Cookie: 'synthetic=not-authority', Authorization: 'Bearer synthetic-forged', 'X-User-Id': 'foreign', 'X-Service-Assertion': 'synthetic-forged' } }), 101);
      const actual = observed(); assert.equal(actual.upgrades, 1);
      assert.equal(actual.lastUpgrade.url, '/_next/hmr?id=synthetic-development-session');
      assert.equal(actual.lastUpgrade.headers.origin, 'https://localhost:18444');
      assert.equal(actual.lastUpgrade.headers.host, 'localhost:18444');
      assert.equal(actual.lastUpgrade.headers['x-forwarded-proto'], 'https');
      assert.equal(actual.lastUpgrade.headers.connection.toLowerCase(), 'upgrade');
      assert.equal(actual.lastUpgrade.headers.upgrade.toLowerCase(), 'websocket');
      for (const header of ['cookie', 'authorization', 'x-user-id', 'x-service-assertion']) assert.equal(actual.lastUpgrade.headers[header], undefined);
    });
    await t.test('missing, foreign, prefix-match and HTTP Origins never reach the upgrade handler', async () => {
      const before = observed().upgrades;
      for (const Origin of ['', 'null', 'https://foreign.invalid', 'https://localhost:18444.evil', 'http://localhost:18444']) assert.equal(await request({ headers: { Origin } }), 403);
      assert.equal(observed().upgrades, before);
    });
    await t.test('non-websocket, unsupported methods and near-match paths cannot Upgrade', async () => {
      const before = observed().upgrades;
      assert.equal(await request({ websocket: false }), 400);
      assert.equal(await request({ headers: { Upgrade: 'h2c' } }), 400);
      assert.equal(await request({ headers: { Connection: 'close' } }), 400);
      assert.equal(await request({ method: 'POST' }), 405);
      for (const pathname of ['/_next/hmr/', '/_next/hmr-extra', '/register', '/api/v1/jobs']) {
        assert.equal(await request({ pathname }), 200);
        assert.equal(observed().lastHttp.headers.upgrade, undefined);
        assert.equal(observed().lastHttp.headers.connection, undefined);
      }
      assert.equal(observed().upgrades, before);
    });
    await t.test('certificate verification is mandatory, not disabled for local HMR', async () => {
      await assert.rejects(request({ trust: false }));
      assert.equal(await request(), 101);
    });
  } finally {
    // Each name is exclusive to this fixture; no shared Compose resource is touched.
    for (const container of [name, upstream]) spawnSync('docker', ['rm', '-f', container], { stdio: 'ignore' });
    try { if (networkCreated) docker('network', 'rm', name); }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});
