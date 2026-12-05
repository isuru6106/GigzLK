import { databaseConfig } from './runtime-config';
import { applyMigrations } from './migrations';

if (require.main === module) {
  Promise.resolve().then(() => applyMigrations(databaseConfig())).then(
    () => console.log('Contract migrations verified and applied.'),
    () => { console.error('Contract migration failed; check configuration, database access and migration history.'); process.exitCode = 1; },
  );
}
