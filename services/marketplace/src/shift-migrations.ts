import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool, type PoolConfig, type PoolClient } from 'pg';
import { checkSchema } from './migrations';
// Separate explicit owner entry point. Normal migrate/readiness/startup unchanged.
export function shiftMigrationPlan() {
  const name = '001_shift_source.sql';
  const sql = readFileSync(join(__dirname, '../shift-migrations', name), 'utf8').replace(/\r\n/g, '\n');
  return [{ name, sql, checksum: createHash('sha256').update(sql).digest('hex') }];
}
export async function applyShiftSourceMigrations(config: PoolConfig) {
  const pool = new Pool(config); let client: PoolClient | undefined;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout='2s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('gigzlk.marketplace.schema.v1',0))");
    await checkSchema(client);
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('gigzlk.marketplace.shift-schema.v1',0))");
    await client.query('CREATE TABLE IF NOT EXISTS marketplace_shift_schema_migration(name text PRIMARY KEY,checksum char(64) NOT NULL)');
    const rows = (await client.query('SELECT name,checksum FROM marketplace_shift_schema_migration ORDER BY name')).rows;
    const plan = shiftMigrationPlan();
    if (rows.length > plan.length || rows.some((row, i) => row.name !== plan[i]?.name || row.checksum !== plan[i]?.checksum)) throw Error('Shift migration history mismatch');
    for (const migration of plan.slice(rows.length)) {
      await client.query(migration.sql);
      await client.query('INSERT INTO marketplace_shift_schema_migration VALUES($1,$2)', [migration.name, migration.checksum]);
    }
    await client.query('COMMIT');
  } catch (error) { await client?.query('ROLLBACK').catch(() => {}); throw error; }
  finally { client?.release(); await pool.end(); }
}
