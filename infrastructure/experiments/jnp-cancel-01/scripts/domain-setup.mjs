// Called only by the owning disposable runner, never a deployment/provision API.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const exec = promisify(execFile);
export async function migrateDomain({ options, database }) {
  const authDir = fileURLToPath(new URL('../../../../services/auth/', import.meta.url));
  const owner = options('jnp_migration_owner', database);
  const url = new URL(`postgresql://127.0.0.1:${owner.port}/${database}`);
  url.username = owner.user; url.password = owner.password;
  await exec(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'],
    { cwd: authDir, env: { ...process.env, DATABASE_URL: url.href }, timeout: 120000, windowsHide: true });
}
export async function prepareDomain({ auth }) {
  await auth.query(`GRANT SELECT ON "AuthAdmissionControl","AuthAdmissionNamespace","AuthRecoveryWorkerGrant",
    "AuthAdmissionCancellationFence","AuthAdmissionReservation","AuthLoginAttempt","AuthSession","ServiceAssertionReplay","_prisma_migrations" TO auth_runtime;
    GRANT UPDATE("activeHour","closedThroughHour","updatedAt") ON "AuthAdmissionControl" TO auth_runtime,auth_revoker;
    GRANT SELECT ON "AuthAdmissionControl","AuthAdmissionNamespace","AuthRecoveryWorkerGrant" TO auth_revoker;
    GRANT UPDATE("closedAt") ON "AuthAdmissionNamespace" TO auth_runtime,auth_revoker;
    GRANT UPDATE(id) ON "AuthRecoveryWorkerGrant" TO auth_runtime;
    GRANT UPDATE("revokedAt") ON "AuthRecoveryWorkerGrant" TO auth_revoker;
    GRANT INSERT,SELECT ON "AuthAdmissionCancellationFence","ServiceAssertionReplay" TO auth_runtime;
    GRANT UPDATE(state,"cancelledAt","reconciliationPending") ON "AuthAdmissionReservation" TO auth_runtime;
    GRANT UPDATE(state,"cancelledAt") ON "AuthLoginAttempt" TO auth_runtime;
    GRANT UPDATE("revokedAt") ON "AuthSession" TO auth_runtime;
    GRANT INSERT ON "AuthRecoveryWorkerGrant" TO jnp_provisioning;`);
  const epoch = randomUUID(), namespaceId = randomUUID(), restoreEpoch = randomUUID();
  await auth.query(`INSERT INTO "AuthAdmissionControl"(id,epoch,enabled,"activeHour","closedThroughHour","updatedAt")
    VALUES('admission',$1,true,floor(extract(epoch FROM clock_timestamp())/3600),floor(extract(epoch FROM clock_timestamp())/3600)-1,clock_timestamp())`, [epoch]);
  await auth.query(`INSERT INTO "AuthAdmissionNamespace"(id,epoch,hour,"openedAt")
    VALUES($1,$2,floor(extract(epoch FROM clock_timestamp())/3600),clock_timestamp())`, [namespaceId, epoch]);
  const records = [];
  for (let i = 0; i < 12; i++) {
    const write = await auth.connect();
    try {
      await write.query('BEGIN'); await write.query("SELECT id FROM \"AuthAdmissionControl\" WHERE id='admission' FOR UPDATE");
      const record = { account: randomUUID(), reservation: randomUUID(), attempt: randomUUID(), session: randomUUID(), grantId: randomUUID(),
        contextBinding: randomUUID(), attemptComponent: randomUUID(), namespaceId, epoch, restoreEpoch, jobId: randomUUID(), operationId: randomUUID() };
      const created = new Date(Date.now() - 1000);
      await write.query(`INSERT INTO "Account"(id,email,"emailNormalized","passwordHash",status,"emailVerifiedAt","updatedAt")
        VALUES($1,$2,$2,'synthetic-not-a-password','ACTIVE',clock_timestamp(),clock_timestamp())`, [record.account, record.account + '@example.test']);
      await write.query(`INSERT INTO "AuthAdmissionReservation"(id,"namespaceId","attemptComponent","callerIssuer",audience,operation,"contextBinding","authorizationHash",
        state,"createdAt","authorizationExpiresAt","issuanceExpiresAt","recoveryExpiresAt","consumedAt","reconciliationPending")
        VALUES($1,$2,$3,'urn:test:bff','MARKETPLACE','/internal/v1/auth/login',$4,$5,'CONSUMED',$6,
        $6::timestamptz+interval '5 minutes',$6::timestamptz+interval '5 minutes',$6::timestamptz+interval '24 hours',$6,false)`,
      [record.reservation, namespaceId, record.attemptComponent, record.contextBinding, randomBytes(32).toString('hex'), created]);
      await write.query(`INSERT INTO "AuthLoginAttempt"(id,"reservationId","callerIssuer",audience,"contextBinding",state,"admittedAt","issuanceExpiresAt","recoveryExpiresAt")
        VALUES($1,$2,'urn:test:bff','MARKETPLACE',$3,'COMMITTED',$4,$4::timestamptz+interval '5 minutes',$4::timestamptz+interval '24 hours')`,
      [record.attempt, record.reservation, record.contextBinding, created]);
      await write.query(`INSERT INTO "AuthSession"(id,"accountId",audience,"loginAttemptId","authenticatedAt","createdAt","expiresAt")
        VALUES($1,$2,'MARKETPLACE',$3,$4,$4,$4::timestamptz+interval '1 hour')`,
      [record.session, record.account, record.attempt, created]);
      await write.query('COMMIT');
      records.push(record);
    } catch (error) { await write.query('ROLLBACK'); throw error; } finally { write.release(); }
  }
  return { records, restoreEpoch };
}
