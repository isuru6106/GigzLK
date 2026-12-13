import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool, type PoolConfig, type PoolClient } from 'pg';

export function migrationPlan() {
  return ['001_accepted_contract.sql', '002_service_assertion_replay.sql', '003_domain_outbox.sql', '004_http_handoff.sql'].map(name => {
    // Canonicalize checkout line endings so Windows and Linux checksums agree.
    const sql = readFileSync(join(__dirname, '../migrations', name), 'utf8').replace(/\r\n/g, '\n');
    return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') };
  });
}

function validateLedger(rows: { name: string; checksum: string }[], plan: ReturnType<typeof migrationPlan>) {
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].name !== plan[i]?.name || rows[i].checksum !== plan[i]?.checksum) {
      throw new Error('Contract migration history does not match this build');
    }
  }
}

export async function checkSchema(client: Pool | PoolClient, plan = migrationPlan()): Promise<void> {
  const ledger = await client.query('SELECT name, checksum FROM contract_schema_migration ORDER BY name');
  validateLedger(ledger.rows, plan);
  if (ledger.rows.length !== plan.length) throw new Error('Contract migrations are incomplete');
  await client.query('SELECT id,enabled,retained_limit FROM contract_http_control LIMIT 0');
  await client.query('SELECT caller_issuer,caller_subject,caller_audience,request_key,binding,snapshot FROM contract_handoff_request LIMIT 0');
  await client.query('SELECT id, assignment_id, source_offer_id, publisher_id, worker_id, payload, recorded_at FROM accepted_contract LIMIT 0');
  await client.query('SELECT issuer, jti, expires_at, consumed_at FROM contract_service_assertion_replay LIMIT 0');
  await client.query('SELECT event_id,event_type,aggregate_id,aggregate_version,data,sent_at FROM contract_event_outbox LIMIT 0');
}

export async function applyMigrations(config: PoolConfig): Promise<void> {
  const plan = migrationPlan();
  const pool = new Pool(config);
  let client: PoolClient | undefined;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout = '2s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('gigzlk.contract.schema.v1', 0))");
    await client.query(`CREATE TABLE IF NOT EXISTS contract_schema_migration (
      name text PRIMARY KEY, checksum char(64) NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT clock_timestamp())`);
    const ledger = await client.query('SELECT name, checksum FROM contract_schema_migration ORDER BY name');
    validateLedger(ledger.rows, plan);
    for (const migration of plan.slice(ledger.rows.length)) {
      await client.query(migration.sql);
      await client.query('INSERT INTO contract_schema_migration (name, checksum) VALUES ($1, $2)',
        [migration.name, migration.checksum]);
    }
    await checkSchema(client, plan);
    await client.query('COMMIT');
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client?.release();
    await pool.end();
  }
}
