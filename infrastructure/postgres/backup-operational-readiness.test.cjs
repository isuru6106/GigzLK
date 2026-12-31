'use strict';
const {test} = require('node:test'), assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {validate} = require('./backup-operational-readiness.cjs');
const now = Date.parse('2026-12-31T00:00:00.000Z');
function fixture() { return {schemaVersion:1,status:'REVIEWED',retentionDays:30,rpoSeconds:3600,rtoSeconds:7200,
  offHostEncryption:{enabled:true,keyRotationReviewed:true,restoreKeyAccessTested:true},schedule:{enabled:true,failureAlertTested:true},
  restoreDrill:{lastSuccessAt:new Date(now-1000).toISOString(),evidenceSha256:'a'.repeat(64),maxAgeDays:1,measuredRpoSeconds:100,measuredRtoSeconds:200,integrityVerified:true},
  independentAuthorityRecovery:{reviewed:true,missingStaleRevokedDenied:true,reconciliationEvidenceSha256:'b'.repeat(64)},
  approvals:{backupOwner:true,security:true,dataOwner:true}}; }
test('complete synthetic declarations pass without granting activation',()=>{const r=validate(fixture(),now);assert.equal(r.status,'PASS');assert.equal(r.runtimeActivationApproved,false);assert.equal(r.evidenceType,'DECLARATIONS_ONLY_NOT_VERIFIED_APPROVAL');});
for (const [name,patch,code] of [
  ['retention',p=>p.retentionDays=null,'RETENTION_RECOVERY_OBJECTIVES_REQUIRED'],
  ['encryption',p=>p.offHostEncryption.enabled=false,'OFF_HOST_ENCRYPTION_EVIDENCE_REQUIRED'],
  ['key recovery',p=>p.offHostEncryption.restoreKeyAccessTested=false,'OFF_HOST_ENCRYPTION_EVIDENCE_REQUIRED'],
  ['schedule',p=>p.schedule.failureAlertTested=false,'BACKUP_SCHEDULE_ALERT_EVIDENCE_REQUIRED'],
  ['stale drill',p=>p.restoreDrill.lastSuccessAt=new Date(now-2*86400000).toISOString(),'RESTORE_DRILL_STALE_OR_INVALID'],
  ['future drill',p=>p.restoreDrill.lastSuccessAt=new Date(now+1000).toISOString(),'RESTORE_DRILL_STALE_OR_INVALID'],
  ['RPO missed',p=>p.restoreDrill.measuredRpoSeconds=4000,'RECOVERY_OBJECTIVES_NOT_MET'],
  ['RTO missed',p=>p.restoreDrill.measuredRtoSeconds=8000,'RECOVERY_OBJECTIVES_NOT_MET'],
  ['independent control',p=>p.independentAuthorityRecovery.missingStaleRevokedDenied=false,'INDEPENDENT_AUTHORITY_RECOVERY_REQUIRED'],
  ['approval absent',p=>p.approvals.security=false,'OWNER_APPROVALS_REQUIRED'],
  ['unknown input',p=>p.databaseUrl='AUDIT_SENTINEL_ONLY','POLICY_SCHEMA_INVALID'],
  ['review pending',p=>p.status='PROPOSED','POLICY_REVIEW_REQUIRED']])test(name+' blocks',()=>{const p=fixture();patch(p);const r=validate(p,now);assert.equal(r.status,'BLOCKED');assert.ok(r.codes.includes(code));});
test('example remains blocked; CLI reads no database or secret and sanitizes failures',t=>{
  const example=path.join(__dirname,'backup-readiness.example.json');
  const r=spawnSync(process.execPath,[path.join(__dirname,'drill-learning-backup-restore.cjs'),'--check-readiness',example],{encoding:'utf8',env:{PATH:''}});
  assert.equal(r.status,2);assert.equal(JSON.parse(r.stdout).status,'BLOCKED');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'gigzlk-backup-policy-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'AUDIT_SENTINEL_ONLY.json');fs.writeFileSync(file,'x'.repeat(32769));
  for(const args of [['--check-readiness',file],['--check-readiness','AUDIT_SENTINEL_ONLY'],['--check-readiness',example,'--unsafe']]){
    const x=spawnSync(process.execPath,[path.join(__dirname,'drill-learning-backup-restore.cjs'),...args],{encoding:'utf8',env:{PATH:''}});
    assert.equal(x.status,2);assert.ok(!(x.stdout+x.stderr).includes('AUDIT_SENTINEL_ONLY'));
  }
});
