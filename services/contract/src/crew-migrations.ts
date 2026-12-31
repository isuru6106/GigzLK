import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool, type PoolConfig, type PoolClient } from 'pg';
import { checkSchema } from './migrations';
// Separate explicit owner entry point. Normal migrate/readiness/startup unchanged.
export function crewMigrationPlan() {
  const name = '001_owner_associations.sql';
  const sql = readFileSync(join(__dirname, '../crew-migrations', name), 'utf8').replace(/\r\n/g, '\n');
  return [{ name, sql, checksum: createHash('sha256').update(sql).digest('hex') }];
}
export async function applyCrewAssociationMigrations(config: PoolConfig) {
  const pool = new Pool(config); let client: PoolClient | undefined;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout='2s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('gigzlk.contract.schema.v1',0))");
    await checkSchema(client);
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('gigzlk.contract.crew-schema.v1',0))");
    await client.query('CREATE TABLE IF NOT EXISTS contract_crew_schema_migration(name text PRIMARY KEY,checksum char(64) NOT NULL)');
    const rows = (await client.query('SELECT name,checksum FROM contract_crew_schema_migration ORDER BY name')).rows;
    const plan = crewMigrationPlan();
    if (rows.length > plan.length || rows.some((row, i) => row.name !== plan[i]?.name || row.checksum !== plan[i]?.checksum)) throw Error('Crew migration history mismatch');
    for (const migration of plan.slice(rows.length)) {
      await client.query(migration.sql);
      await client.query('INSERT INTO contract_crew_schema_migration VALUES($1,$2)', [migration.name, migration.checksum]);
    }
    await client.query('COMMIT');
  } catch (error) { await client?.query('ROLLBACK').catch(() => {}); throw error; }
  finally { client?.release(); await pool.end(); }
}
