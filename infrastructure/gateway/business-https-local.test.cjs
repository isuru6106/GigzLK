const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=n=>fs.readFileSync(path.join(__dirname,n),'utf8').replace(/\r\n/g,'\n');
test('HTTPS ingress preserves all HTTP route and credential boundaries',()=>{
 const http=read('nginx.business-local.conf');
 const expected=http.replaceAll('http://localhost:18081','https://localhost:18444')
 .replaceAll('Host localhost:18081','Host localhost:18444')
 .replace('listen 8080;', 'listen 8443 ssl;\n        ssl_certificate /run/secrets/gateway_certificate;\n        ssl_certificate_key /run/secrets/gateway_private_key;\n        ssl_protocols TLSv1.2 TLSv1.3;')
 .replaceAll('proxy_set_header Host localhost:18444;', 'proxy_set_header Host localhost:18444;\n            proxy_set_header X-Forwarded-Proto https;')
 .replace('proxy_set_header X-CSRF-Token $http_x_csrf_token;', 'proxy_set_header X-CSRF-Token $http_x_csrf_token;\n            # BFF-local confirmation selector only, never context/payload authority.\n            proxy_set_header X-Gigzlk-Context-Mode $http_x_gigzlk_context_mode;');
 const actual=read('nginx.business-https-local.conf').replace(/        # BEGIN LOCAL NEXT HMR[^]*?        # END LOCAL NEXT HMR\n/,'');
 assert.equal(actual,expected);
});

test('context-mode forwarding is explicit while API authority headers remain rejected',()=>{
 const config=read('nginx.business-https-local.conf');
 const api=config.slice(config.indexOf('location /api/ {'),config.indexOf('# BEGIN LOCAL NEXT HMR'));
 assert.match(api,/proxy_pass_request_headers off;/);
 assert.match(api,/proxy_set_header X-Gigzlk-Context-Mode \$http_x_gigzlk_context_mode;/);
 assert.match(api,/proxy_set_header X-CSRF-Token \$http_x_csrf_token;/);
 const forwarded=[...api.matchAll(/proxy_set_header\s+(\S+)\s+/g)].map(match=>match[1].toLowerCase());
 assert.deepEqual(forwarded,['host','x-forwarded-proto','connection','cookie','origin','sec-fetch-site','x-csrf-token','x-gigzlk-context-mode','content-type','content-length']);
 for(const name of ['authorization','proxy-authorization','x-user-id','x-account-id','x-role','x-service-assertion'])assert.equal(forwarded.includes(name),false);
 assert.doesNotMatch(config,/proxy_pass_request_headers on;/);
});
test('TLS composition is opt-in loopback and mounts only leaf certificate/key',()=>{
 const c=read('compose.business-https-local.yaml');
 assert.match(c,/profiles: \[business-https-local\]/);
 assert.match(c,/127\.0\.0\.1:18444:8443/);
 assert.match(c,/create_host_path: false/);
 assert.match(c,/file: \.\/\.local\/gateway\.crt/);
 assert.match(c,/file: \.\/\.local\/gateway\.key/);
 assert.doesNotMatch(c,/ca\.key|NODE_TLS_REJECT_UNAUTHORIZED|DATABASE_URL|enabled.*true/);
});

test('local HMR is exact-path, exact-origin and websocket-only without cookie or authority forwarding',()=>{
 const config=read('nginx.business-https-local.conf');
 const hmr=config.slice(config.indexOf('# BEGIN LOCAL NEXT HMR'),config.indexOf('# END LOCAL NEXT HMR'));
 assert.match(hmr,/location = \/_next\/hmr \{/);
 for(const rule of ['if ($request_method != GET) { return 405; }','if ($socket_origin_allowed = 0) { return 403; }','if ($socket_upgrade_allowed = 0) { return 400; }','if ($socket_connection_allowed = 0) { return 400; }'])assert.ok(hmr.includes(rule));
 assert.match(config,/map \$http_origin \$socket_origin_allowed \{\s*default 0;\s*"https:\/\/localhost:18444" 1;\s*\}/);
 assert.match(hmr,/proxy_http_version 1\.1;/);
 assert.match(hmr,/proxy_pass_request_headers off;/);
 const forwarded=[...hmr.matchAll(/proxy_set_header\s+(\S+)\s+/g)].map(m=>m[1].toLowerCase());
 assert.deepEqual(forwarded,['host','x-forwarded-proto','upgrade','connection','origin','sec-websocket-key','sec-websocket-version']);
 assert.equal(read('nginx.business-local.conf').includes('location = /_next/hmr'),false);
 assert.equal(read('nginx.conf').includes('location = /_next/hmr'),false);
});
