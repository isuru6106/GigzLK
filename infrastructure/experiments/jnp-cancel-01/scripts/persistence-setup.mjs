// Owned-runner setup only: separate fence DB, roles and disposable TLS identity.
import { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
export async function preparePersistence({ bootstrap, auth, options, nonce, directory }) {
  const database = 'jnp_fence_' + nonce;
  await bootstrap.query(`CREATE DATABASE ${database} OWNER jnp_migration_owner`);
  await bootstrap.query(`REVOKE ALL ON DATABASE ${database} FROM PUBLIC`);
  await bootstrap.query(`GRANT CONNECT ON DATABASE ${database} TO jnp_migration_owner,jnp_fence_writer,jnp_fence_worker,jnp_fence_operator`);
  const owner = new Pool(options('jnp_migration_owner', database));
  const scope = { environment: 'JNP-CANCEL-01', incarnation: randomUUID(), epoch: randomUUID(), revision: '1' };
  try {
    await owner.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
    await owner.query(await readFile(new URL('../sql/001_postgres_fence.sql', import.meta.url), 'utf8'));
    await owner.query('INSERT INTO jnp_fence.control(id,environment,incarnation,epoch,revision,max_active) VALUES(true,$1,$2,$3,$4,2)', Object.values(scope));
    await owner.query('INSERT INTO jnp_fence.epochs VALUES($1,$2)', [scope.epoch, scope.revision]);
    for (const role of ['jnp_fence_writer', 'jnp_fence_worker', 'jnp_fence_operator']) {
      await owner.query(`GRANT USAGE ON SCHEMA jnp_fence TO ${role}; GRANT SELECT ON ALL TABLES IN SCHEMA jnp_fence TO ${role};
        GRANT UPDATE(active) ON jnp_fence.control TO ${role};
        GRANT UPDATE(state,evidence_id,evidence_hash,updated_at,attempts,lease_id,lease_version,lease_owner,lease_until,next_attempt_at,manual_review) ON jnp_fence.tickets TO ${role}`);
    }
    await owner.query(`GRANT INSERT ON jnp_fence.tickets TO jnp_fence_writer;
      GRANT INSERT ON jnp_fence.recovery_operations,jnp_fence.epochs TO jnp_fence_operator;
      GRANT UPDATE(incarnation,epoch,revision) ON jnp_fence.control TO jnp_fence_operator`);
  } finally { await owner.end(); }
  // Receipt is a proposed INTERNAL writer contract, applied ONLY to fixture DB.
  await auth.query(`CREATE TABLE jnp_domain_receipt(ticket_id uuid PRIMARY KEY,operation_key varchar(64) NOT NULL,
    scope_hash varchar(64) NOT NULL,evidence_id varchar(255) NOT NULL);
    GRANT SELECT,INSERT ON jnp_domain_receipt TO auth_runtime`);
  const openssl = process.platform === 'win32' ? 'C:/Program Files/Git/usr/bin/openssl.exe' : 'openssl';
  const cert = args => exec(openssl, args, { cwd: directory, timeout: 30000, windowsHide: true });
  await cert(['req','-x509','-newkey','rsa:2048','-nodes','-keyout','ca.key','-out','ca.crt','-days','1','-subj','/CN=JNP disposable CA']);
  await cert(['req','-newkey','rsa:2048','-nodes','-keyout','server.key','-out','server.csr','-subj','/CN=localhost']);
  await writeFile(join(directory, 'tls.cnf'), 'subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\n');
  await cert(['x509','-req','-in','server.csr','-CA','ca.crt','-CAkey','ca.key','-CAcreateserial','-out','server.crt','-days','1','-extfile','tls.cnf']);
  return { scope, writer: options('jnp_fence_writer', database), worker: options('jnp_fence_worker', database), operator: options('jnp_fence_operator', database) };
}
