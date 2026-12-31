'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=__dirname,read=p=>JSON.parse(fs.readFileSync(path.join(root,p),'utf8').replace(/^\uFEFF/,''));
test('platform candidate preserves baseline and uses private file discovery without invented targets',()=>{
  const baseline=read('prometheus/readiness.json'),candidate=read('prometheus/platform-readiness.json');
  assert.deepEqual(candidate.global,baseline.global);assert.deepEqual(candidate.scrape_configs[0],baseline.scrape_configs[0]);
  assert.deepEqual(candidate.rule_files,['alerts.json','platform-alerts.json']);
  for(const s of candidate.scrape_configs.slice(1)){assert.equal(s.static_configs,undefined);assert.ok(s.file_sd_configs[0].files[0].startsWith('targets/'));assert.equal(s.scrape_timeout,'3s');assert.equal(s.sample_limit,1000);assert.equal(s.body_size_limit,'128KB');assert.ok(s.metric_relabel_configs[0].regex.includes('token'));}
  assert.equal(candidate.alerting.alertmanagers[0].static_configs[0].targets[0],'alertmanager:9093');
});
test('all candidate alerts have hold, safe labels, fixture hold/recovery assertions and coverage',()=>{
  const rules=read('prometheus/platform-alerts.json').groups[0].rules,unit=read('prometheus/platform-alerts.test.yaml');
  assert.equal(rules.length,11);assert.equal(new Set(rules.map(r=>r.alert)).size,11);
  for(const r of rules){assert.equal(r.for,'2m');assert.deepEqual(r.labels,{severity:'warning'});assert.ok(!r.expr.includes('or vector(0)'));const cases=unit.tests.filter(t=>t.alert_rule_test.some(a=>a.alertname===r.alert&&a.exp_alerts.length));assert.ok(cases.length,r.alert);for(const t of cases){assert.equal(t.alert_rule_test[0].exp_alerts.length,0);assert.equal(t.alert_rule_test[1].exp_alerts.length,1);assert.equal(t.alert_rule_test[2].exp_alerts.length,0);}}
  assert.ok(unit.tests.some(t=>t.name==='expected replica partial'));assert.ok(unit.tests.some(t=>t.name==='healthy expected replicas and quiet metrics'));
});
test('alert delivery is a non-routable reviewed template with TLS and mounted token only',()=>{
  const a=read('alertmanager/readiness.json'),w=a.receivers[0].webhook_configs[0];
  assert.equal(new URL(w.url).protocol,'https:');assert.ok(new URL(w.url).hostname.endsWith('.invalid'));
  assert.equal(w.http_config.tls_config.insecure_skip_verify,false);assert.equal(w.http_config.authorization.credentials_file,'/run/secrets/alert_receiver_token');assert.equal(w.http_config.authorization.credentials,undefined);assert.equal(w.send_resolved,true);assert.equal(a.route.receiver,a.receivers[0].name);
});
test('dashboard uses no fabricated zeros, raw identifiers or live activation claims',()=>{
  const d=read('grafana/dashboards/platform-readiness.json');assert.equal(d.panels.length,9);assert.ok(d.title.includes('no live telemetry acceptance'));
  for(const p of d.panels){assert.ok(!p.targets[0].expr.includes('or vector(0)'));assert.equal(p.datasource.uid,'gigzlk-readiness');assert.ok(!/account_id|token|cookie|email/.test(p.targets[0].expr));}
});
