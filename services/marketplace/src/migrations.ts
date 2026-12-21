import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool, type PoolConfig, type PoolClient } from 'pg';

export function migrationPlan() {
  return ['001_job_publication_application_submission.sql', '002_job_lifecycle.sql', '003_application_management.sql', '004_offers.sql', '005_job_drafts.sql', '006_domain_outbox.sql', '007_job_metadata.sql'].map(name => {
    // Canonicalize checkout line endings so Windows and Linux checksums agree.
    const sql = readFileSync(join(__dirname, '../migrations', name), 'utf8').replace(/\r\n/g, '\n');
    return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') };
  });
}

function validateLedger(rows: { name: string; checksum: string }[], plan: ReturnType<typeof migrationPlan>) {
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].name !== plan[i]?.name || rows[i].checksum !== plan[i]?.checksum) {
      throw new Error('Marketplace migration history does not match this build');
    }
  }
}

export async function checkSchema(client: Pool | PoolClient, plan = migrationPlan()): Promise<void> {
  const ledger = await client.query('SELECT name, checksum FROM marketplace_schema_migration ORDER BY name');
  validateLedger(ledger.rows, plan);
  if (ledger.rows.length !== plan.length) throw new Error('Marketplace migrations are incomplete');
  await client.query('SELECT id, publisher_id, request_id, title, description, budget_minor, published_at, state, revision, original_title, original_description, original_budget_minor, capacity FROM marketplace_job LIMIT 0');
  await client.query('SELECT id, job_id, applicant_id, message, submitted_at, state, revision, job_revision FROM marketplace_application LIMIT 0');
  await client.query('SELECT id, request_id, job_id, application_id, publisher_id, worker_id, terms, gross_minor, currency, expires_at, created_at, state, revision, accepted_at, job_revision, application_revision FROM marketplace_offer LIMIT 0');
  await client.query('SELECT offer_id, payload, created_at FROM marketplace_contract_handoff LIMIT 0');
  await client.query('SELECT id, publisher_id, request_id, publication_request_id, creation_snapshot, title, description, budget_minor, state, revision, job_id, published_from_revision, published_at, created_at, updated_at FROM marketplace_job_draft LIMIT 0');
  await client.query('SELECT metadata_version,category,location,shift_type FROM marketplace_job LIMIT 0');
  await client.query('SELECT catalogue_version,category_ready,location_ready,shift_type_ready FROM marketplace_job_metadata_control WHERE id=true');
  await client.query('SELECT event_id,event_type,aggregate_id,aggregate_version,occurred_at,data,claim_id,lease_until,sent_at FROM marketplace_event_outbox LIMIT 0');
}

export async function applyMigrations(config: PoolConfig): Promise<void> {
  const plan = migrationPlan();
  const pool = new Pool(config);
  let client: PoolClient | undefined;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout = '2s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('gigzlk.marketplace.schema.v1', 0))");
    await client.query(`CREATE TABLE IF NOT EXISTS marketplace_schema_migration (
      name text PRIMARY KEY, checksum char(64) NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT clock_timestamp())`);
    const ledger = await client.query('SELECT name, checksum FROM marketplace_schema_migration ORDER BY name');
    validateLedger(ledger.rows, plan);
    for (const migration of plan.slice(ledger.rows.length)) {
      await client.query(migration.sql);
      await client.query('INSERT INTO marketplace_schema_migration (name, checksum) VALUES ($1, $2)',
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
