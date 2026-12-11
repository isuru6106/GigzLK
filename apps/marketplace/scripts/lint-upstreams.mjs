import { ESLint } from 'eslint';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../../../', import.meta.url));
const app = fileURLToPath(new URL('../', import.meta.url));
const base = new ESLint({ cwd: app });
const config = await base.calculateConfigForFile(app + 'server/auth/service-upstreams.test.ts');
const { language, ...flat } = config; void language;
const runner = new ESLint({ cwd: app, overrideConfigFile: true, overrideConfig: { ...flat, files: ['**/*.ts'] }, ignore: false });
const results = [];
// Apply the same server TypeScript rules to shared sources; lintText's virtual
// path keeps the app's plugins/resolver context, while tsc resolves real imports.
for (const name of await readdir(root + 'packages/bff')) if (name.endsWith('.ts'))
  results.push(...await runner.lintText(await readFile(root + 'packages/bff/' + name, 'utf8'), { filePath: app + 'server/upstreams/shared/' + name }));
process.stdout.write((await runner.loadFormatter('stylish')).format(results));
if (results.some(result => result.errorCount || result.warningCount)) process.exitCode = 1;
