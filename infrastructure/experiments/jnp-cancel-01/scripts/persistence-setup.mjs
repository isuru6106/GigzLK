// Owned-runner setup only: separate fence DB, roles and disposable TLS identity.
import { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
export async function preparePersistence({ bootstrap, auth, bff, options, nonce, directory }) {
  const database = 'jnp_fence_' + nonce;
  await bootstrap.query(`CREATE DATABASE ${database} OWNER jnp_migration_owner`);
  await bootstrap.query(`REVOKE ALL ON DATABASE ${database} FROM PUBLIC`);
  await bootstrap.query(`GRANT CONNECT ON DATABASE ${database} TO jnp_migration_owner,jnp_fence_writer,jnp_fence_worker,jnp_fence_operator`);
  const owner = new Pool(options('jnp_migration_owner', database));
  const scope = { environment: 'JNP-CANCEL-01', incarnation: randomUUID(), epoch: randomUUID(), revision: '1' };
  try {
    await owner.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
    await owner.query(await readFile(new URL('../sql/001_postgres_fence.sql', import.meta.url), 'utf8'));
    await owner.query(await readFile(new URL('../sql/002_listing_progress.sql', import.meta.url), 'utf8'));
    await owner.query(await readFile(new URL('../sql/005_fence_evidence_integrity.sql', import.meta.url), 'utf8'));
    await owner.query('INSERT INTO jnp_fence.control(id,environment,incarnation,epoch,revision,max_active) VALUES(true,$1,$2,$3,$4,2)', Object.values(scope));
    await owner.query('INSERT INTO jnp_fence.epochs VALUES($1,$2)', [scope.epoch, scope.revision]);
    for (const role of ['jnp_fence_writer', 'jnp_fence_worker', 'jnp_fence_operator']) {
      await owner.query(`GRANT USAGE ON SCHEMA jnp_fence TO ${role}; GRANT SELECT ON ALL TABLES IN SCHEMA jnp_fence TO ${role};
        GRANT UPDATE(active) ON jnp_fence.control TO ${role};
        GRANT UPDATE(state,evidence_id,evidence_hash,updated_at,attempts,lease_id,lease_version,lease_owner,lease_until,next_attempt_at,manual_review) ON jnp_fence.tickets TO ${role}`);
    }
    await owner.query(`GRANT INSERT ON jnp_fence.tickets TO jnp_fence_writer;
      GRANT INSERT ON jnp_fence.listing_progress TO jnp_fence_writer;
      GRANT UPDATE(close_ack) ON jnp_fence.listing_progress TO jnp_fence_writer;
      GRANT INSERT ON jnp_fence.recovery_operations,jnp_fence.epochs TO jnp_fence_operator;
      GRANT UPDATE(incarnation,epoch,revision) ON jnp_fence.control TO jnp_fence_operator`);
  } finally { await owner.end(); }
  const listingDatabase = 'jnp_listing_fence_' + nonce, listingScope = { ...scope, incarnation: randomUUID(), epoch: randomUUID() };
  await bootstrap.query(`CREATE DATABASE ${listingDatabase} OWNER jnp_migration_owner`);
  await bootstrap.query(`REVOKE ALL ON DATABASE ${listingDatabase} FROM PUBLIC; GRANT CONNECT ON DATABASE ${listingDatabase} TO jnp_migration_owner,jnp_fence_writer,jnp_fence_worker`);
  const listingOwner = new Pool(options('jnp_migration_owner', listingDatabase));
  try {
    await listingOwner.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
    for (const file of ['001_postgres_fence.sql','002_listing_progress.sql','005_fence_evidence_integrity.sql']) await listingOwner.query(await readFile(new URL('../sql/' + file, import.meta.url), 'utf8'));
    await listingOwner.query('INSERT INTO jnp_fence.control(id,environment,incarnation,epoch,revision,max_active) VALUES(true,$1,$2,$3,$4,100)', Object.values(listingScope));
    await listingOwner.query('INSERT INTO jnp_fence.epochs VALUES($1,$2)', [listingScope.epoch, listingScope.revision]);
    for (const role of ['jnp_fence_writer','jnp_fence_worker']) await listingOwner.query(`GRANT USAGE ON SCHEMA jnp_fence TO ${role}; GRANT SELECT ON ALL TABLES IN SCHEMA jnp_fence TO ${role};
      GRANT UPDATE(active) ON jnp_fence.control TO ${role}; GRANT UPDATE(state,evidence_id,evidence_hash,updated_at,attempts,lease_id,lease_version,lease_owner,lease_until,next_attempt_at,manual_review) ON jnp_fence.tickets TO ${role}`);
    await listingOwner.query('GRANT INSERT ON jnp_fence.tickets,jnp_fence.listing_progress TO jnp_fence_writer; GRANT UPDATE(close_ack) ON jnp_fence.listing_progress TO jnp_fence_writer');
  } finally { await listingOwner.end(); }
  const marketplaceDatabase = 'jnp_marketplace_' + nonce;
  await bootstrap.query(`CREATE DATABASE ${marketplaceDatabase} OWNER jnp_migration_owner`);
  await bootstrap.query(`REVOKE ALL ON DATABASE ${marketplaceDatabase} FROM PUBLIC; GRANT CONNECT ON DATABASE ${marketplaceDatabase} TO jnp_migration_owner,marketplace_joint_runtime`);
  const market = new Pool(options('jnp_migration_owner', marketplaceDatabase));
  try {
    await market.query('REVOKE ALL ON SCHEMA public FROM PUBLIC; GRANT USAGE ON SCHEMA public TO marketplace_joint_runtime');
    for (const name of ['001_job_publication_application_submission.sql','002_job_lifecycle.sql','003_application_management.sql','004_offers.sql','005_job_drafts.sql'])
      await market.query(await readFile(new URL('../../../../services/marketplace/migrations/' + name, import.meta.url), 'utf8'));
    await market.query(await readFile(new URL('../sql/003_marketplace_listing_receipt.sql', import.meta.url), 'utf8'));
    await market.query('GRANT SELECT,INSERT,UPDATE(state,revision) ON marketplace_job TO marketplace_joint_runtime; GRANT SELECT,INSERT ON marketplace_listing_close_receipt TO marketplace_joint_runtime');
  } finally { await market.end(); }
  await bff.query(await readFile(new URL('../../../../apps/marketplace/server/jobs/cancellation-intent.sql', import.meta.url), 'utf8'));
  await bff.query(await readFile(new URL('../../../../apps/marketplace/server/jobs/listing-receipt.sql', import.meta.url), 'utf8'));
  await bff.query(`INSERT INTO bff_listing_cancel_control VALUES(1,100);
    GRANT SELECT,UPDATE(max_records) ON bff_listing_cancel_control TO bff_joint_runtime;
    GRANT SELECT,INSERT,UPDATE(complete) ON bff_listing_cancel_intent TO bff_joint_runtime;
    GRANT SELECT,INSERT ON bff_listing_cancel_receipt TO bff_joint_runtime`);
  await bff.query(await readFile(new URL('../sql/004_bff_jnp_receipt.sql', import.meta.url), 'utf8'));
  await bff.query('GRANT SELECT,INSERT ON bff_jnp_receipt TO bff_joint_runtime');
  await bff.query('GRANT USAGE ON SCHEMA public TO bff_jnp_reader; GRANT SELECT ON bff_jnp_receipt TO bff_jnp_reader');
  // Exact #302 owner-reviewed layout in a NEW owned DB, never migrate old evidence.
  await auth.query(await readFile(new URL('../../../../services/auth/sql/recovery-domain-receipt.sql', import.meta.url), 'utf8'));
  await auth.query('GRANT SELECT,INSERT ON jnp_domain_receipt TO auth_runtime');
  const openssl = process.platform === 'win32' ? 'C:/Program Files/Git/usr/bin/openssl.exe' : 'openssl';
  const cert = args => exec(openssl, args, { cwd: directory, timeout: 30000, windowsHide: true });
  await cert(['req','-x509','-newkey','rsa:2048','-nodes','-keyout','ca.key','-out','ca.crt','-days','1','-subj','/CN=JNP disposable CA']);
  await cert(['req','-newkey','rsa:2048','-nodes','-keyout','server.key','-out','server.csr','-subj','/CN=localhost']);
  await writeFile(join(directory, 'tls.cnf'), 'subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\n');
  await cert(['x509','-req','-in','server.csr','-CA','ca.crt','-CAkey','ca.key','-CAcreateserial','-out','server.crt','-days','1','-extfile','tls.cnf']);
  return { scope, listingScope, listingWriter: options('jnp_fence_writer', listingDatabase), listingWorker: options('jnp_fence_worker', listingDatabase), marketplace: options('marketplace_joint_runtime', marketplaceDatabase), writer: options('jnp_fence_writer', database), worker: options('jnp_fence_worker', database), operator: options('jnp_fence_operator', database) };
}
