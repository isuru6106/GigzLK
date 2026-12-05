import { runtimeConfig } from './runtime-config';
import { createMarketplaceApp } from './runtime';

async function main() {
  const config = runtimeConfig();
  const app = await createMarketplaceApp(config);
  try { await app.listen(config.port, config.host); }
  catch (error) { await app.close(); throw error; }
  console.log('Marketplace runtime started; business integration remains disabled.');
}

if (require.main === module) {
  main().catch(() => { console.error('Marketplace startup failed; check runtime configuration and port availability.'); process.exitCode = 1; });
}
