'use strict';
const fs = require('node:fs');
function keys(value, expected) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).sort().join('|') === [...expected].sort().join('|');
}
const positive = n => Number.isSafeInteger(n) && n > 0;
const digest = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s) && !/^0+$/.test(s);
function validate(policy, now = Date.now()) {
  const blocked = [];
  if (!keys(policy, ['schemaVersion', 'status', 'retentionDays', 'rpoSeconds', 'rtoSeconds',
    'offHostEncryption', 'schedule', 'restoreDrill', 'independentAuthorityRecovery', 'approvals']))
    return {status: 'BLOCKED', codes: ['POLICY_SCHEMA_INVALID'], runtimeActivationApproved: false};
  if (policy.schemaVersion !== 1 || policy.status !== 'REVIEWED') blocked.push('POLICY_REVIEW_REQUIRED');
  if (![policy.retentionDays, policy.rpoSeconds, policy.rtoSeconds].every(positive)) blocked.push('RETENTION_RECOVERY_OBJECTIVES_REQUIRED');
  const encryption = policy.offHostEncryption;
  if (!keys(encryption, ['enabled', 'keyRotationReviewed', 'restoreKeyAccessTested']) ||
      Object.values(encryption).some(v => v !== true)) blocked.push('OFF_HOST_ENCRYPTION_EVIDENCE_REQUIRED');
  if (!keys(policy.schedule, ['enabled', 'failureAlertTested']) || Object.values(policy.schedule).some(v => v !== true))
    blocked.push('BACKUP_SCHEDULE_ALERT_EVIDENCE_REQUIRED');
  const drill = policy.restoreDrill;
  if (!keys(drill, ['lastSuccessAt', 'evidenceSha256', 'maxAgeDays', 'measuredRpoSeconds', 'measuredRtoSeconds', 'integrityVerified']) ||
      !positive(drill.maxAgeDays) || !digest(drill.evidenceSha256) || drill.integrityVerified !== true ||
      !positive(drill.measuredRpoSeconds) || !positive(drill.measuredRtoSeconds)) blocked.push('RESTORE_DRILL_EVIDENCE_REQUIRED');
  else {
    const timestamp = typeof drill.lastSuccessAt === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(drill.lastSuccessAt) ? Date.parse(drill.lastSuccessAt) : NaN;
    if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString() !== drill.lastSuccessAt || timestamp > now ||
        now - timestamp > drill.maxAgeDays * 86400000) blocked.push('RESTORE_DRILL_STALE_OR_INVALID');
    if (drill.measuredRpoSeconds > policy.rpoSeconds || drill.measuredRtoSeconds > policy.rtoSeconds)
      blocked.push('RECOVERY_OBJECTIVES_NOT_MET');
  }
  const recovery = policy.independentAuthorityRecovery;
  if (!keys(recovery, ['reviewed', 'missingStaleRevokedDenied', 'reconciliationEvidenceSha256']) ||
      recovery.reviewed !== true || recovery.missingStaleRevokedDenied !== true || !digest(recovery.reconciliationEvidenceSha256))
    blocked.push('INDEPENDENT_AUTHORITY_RECOVERY_REQUIRED');
  if (!keys(policy.approvals, ['backupOwner', 'security', 'dataOwner']) || Object.values(policy.approvals).some(v => v !== true))
    blocked.push('OWNER_APPROVALS_REQUIRED');
  return {status: blocked.length ? 'BLOCKED' : 'PASS', codes: blocked,
    evidenceType: 'DECLARATIONS_ONLY_NOT_VERIFIED_APPROVAL', runtimeActivationApproved: false};
}
function cli(args) {
  try {
    if (args.length !== 1) throw Error();
    // Read ONLY the explicitly supplied non-secret policy. Never resolves env files,
    // connects to databases/cloud or opens the referenced backup/evidence itself.
    const fd = fs.openSync(args[0], 'r'); let raw;
    try { if (!fs.fstatSync(fd).isFile() || fs.fstatSync(fd).size > 32768) throw Error();
      const buffer = Buffer.alloc(32769), count = fs.readSync(fd, buffer, 0, buffer.length, 0);
      if (count > 32768) throw Error(); raw = buffer.subarray(0, count).toString('utf8');
    } finally { fs.closeSync(fd); }
    const result = validate(JSON.parse(raw.replace(/^\uFEFF/, '')));
    console.log(JSON.stringify(result)); process.exitCode = result.status === 'PASS' ? 0 : 2;
  } catch { console.log(JSON.stringify({status: 'BLOCKED', codes: ['READINESS_INPUT_INVALID'], runtimeActivationApproved: false})); process.exitCode = 2; }
}
module.exports = {validate, cli};
if (require.main === module) cli(process.argv.slice(2));
