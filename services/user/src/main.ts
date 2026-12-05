import { runtimeConfig } from './runtime-config';
import { createUserApp } from './runtime';

async function main() {
  const config = runtimeConfig();
  const app = await createUserApp(config);
  try { await app.listen(config.port, config.host); }
  catch (error) { await app.close(); throw error; }
  console.log('User runtime started; business integration remains disabled.');
}

if (require.main === module) {
  main().catch(() => { console.error('User startup failed; check runtime configuration and port availability.'); process.exitCode = 1; });
}
