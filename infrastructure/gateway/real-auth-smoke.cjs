const assert = require('node:assert/strict');
const https = require('node:https');
const http = require('node:http');
const fs = require('node:fs');
const { setTimeout: delay } = require('node:timers/promises');
const ca = fs.readFileSync('/certs/ca.crt');
function request(secure, path, authorization) {
  return new Promise((resolve, reject) => {
    const headers = { 'Content-Type': 'application/json' };
    if (authorization) headers.Authorization = authorization;
    const req = (secure ? https : http).request({
      hostname: 'gateway', port: secure ? 8443 : 8080, ca,
      method: 'POST', path, headers, timeout: 3000,
    }, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('Timeout')));
    req.end('{}');
  });
}
(async () => {
  let routed;
  for (let attempt = 0; attempt < 30; attempt++) {
    try { routed = await request(true, '/internal/v1/auth/login', 'Bearer malformed'); break; }
    catch { await delay(500); }
  }
  assert.ok(routed, 'Gateway startup timed out');
  assert.equal(routed.status, 404);
  assert.equal(JSON.parse(routed.body).statusCode, 404);
  assert.match(JSON.parse(routed.body).message, /Cannot POST/);
  assert.equal(routed.headers['cache-control'], 'no-store');
  assert.equal((await request(false, '/internal/v1/auth/login', 'Bearer malformed')).status, 404);
  assert.equal((await request(true, '/internal/v1/auth/login')).status, 401);
  assert.equal((await request(true, '/internal/v1/auth/not-allowed', 'Bearer malformed')).status, 404);
  console.log('Real Auth Gateway smoke passed: TLS routing to Auth, missing private login route confirmed, public and private route denial');
})().catch(error => { console.error(error.message); process.exitCode = 1; });