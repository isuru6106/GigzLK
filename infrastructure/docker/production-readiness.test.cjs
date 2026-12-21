const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..'),read=p=>fs.readFileSync(path.join(root,p),'utf8'),config=JSON.parse(read('infrastructure/docker/compose.production-readiness.yaml'));
test('readiness manifest is separate and every long-running container is non-root/hardened/bounded',()=>{
 for(const [name,s] of Object.entries(config.services)){assert.ok(s.user&&s.user!=='root'&&s.user!=='0');assert.equal(s.read_only,true);assert.deepEqual(s.cap_drop,['ALL']);assert.ok(s.security_opt.includes('no-new-privileges:true'));assert.ok(s.mem_limit&&s.cpus&&s.pids_limit);assert.equal(s.restart,'unless-stopped');assert.ok(s.healthcheck?.test);assert.ok(s.logging.options['max-size']);if(name!=='ingress')assert.equal(s.ports,undefined);}
 assert.equal(config.networks.data.internal,true);assert.equal(config.networks.observability.internal,true);assert.deepEqual(config.services.ingress.networks,['edge']);
});
test('runtime and migration authority stay separate; no accepting profile or automatic migration',()=>{
 assert.equal(config.services.learning.environment.LEARNING_RUNTIME_PROFILE,'DISABLED');assert.equal(config.services.auth.environment.CORE_SPINE_RUNTIME_PROFILE,'DISABLED');assert.equal(config.services.auth.environment.AUTH_PHASE3_ENABLED,'false');
 for(const s of Object.values(config.services)){assert.ok(!JSON.stringify(s.command??[]).includes('migrate'));assert.ok(!(s.secrets??[]).some(n=>n.includes('owner')||n.includes('migration')));}
 assert.equal(config.services.auth.environment.AUTH_ASSERTION_KEYS_FILE,'/run/secrets/auth_assertion_keys');
});
test('TLS ingress has no upstream, internal route, websocket, or metrics forwarding capability',()=>{
 const s=read('infrastructure/docker/nginx.readiness.conf');assert.ok(s.includes('TLSv1.2 TLSv1.3'));assert.ok(!s.includes('proxy_pass'));assert.ok(s.includes('NOT_ACTIVATED'));assert.ok(s.includes('AUTH_UNAVAILABLE'));assert.ok(!s.includes('$http_authorization'));assert.ok(!s.includes('$request_uri'));assert.ok(!s.includes('$remote_addr'));assert.ok(!s.includes('$http_cookie'));
});
test('monitoring is private, has bounded scrape labels and cannot mistake missing data for zero',()=>{
 const p=JSON.parse(read('infrastructure/monitoring/prometheus/readiness.json'));assert.equal(p.scrape_configs[0].sample_limit,1000);assert.equal(p.scrape_configs[0].metrics_path,'/metrics');
 const d=JSON.parse(read('infrastructure/monitoring/grafana/dashboards/readiness.json'));assert.equal(d.panels.length,6);for(const panel of d.panels)assert.ok(!panel.targets[0].expr.includes('or vector(0)'));
 for(const f of ['infrastructure/monitoring/prometheus/alerts.json','infrastructure/monitoring/grafana/provisioning/datasources/readiness.yaml','infrastructure/monitoring/grafana/provisioning/dashboards/readiness.yaml'])assert.ok(JSON.parse(read(f)));
});

const {validate}=require('./validate-production-readiness.cjs');
test('resolved production policy rejects mutable images and unsafe publication/gate changes',()=>{
 const valid=structuredClone(config);for(const service of Object.values(valid.services))service.image='registry.example.invalid/runtime@sha256:'+'a'.repeat(64);assert.equal(validate(valid),true);
 for(const mutate of [c=>{c.services.learning.image='node:latest';},c=>{c.services.auth.ports=['3006:3006'];},c=>{c.services.learning.environment.LEARNING_RUNTIME_PROFILE='REVIEWED_NON_PRODUCTION';},c=>{c.services.learning.cap_drop=[];},c=>{c.services.auth.user='0:1000';},c=>{c.services.auth.privileged=true;}]){const broken=structuredClone(valid);mutate(broken);assert.throws(()=>validate(broken));}
});
