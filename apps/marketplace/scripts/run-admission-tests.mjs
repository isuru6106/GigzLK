import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Node excludes node_modules from relative test discovery. Use an explicit
// absolute compiled test path so Windows and CI both execute the suite.
const testFile = fileURLToPath(new URL('../node_modules/.cache/auth-admission-tests/tests/unit/auth-admission.test.js', import.meta.url));
const result = spawnSync(process.execPath, ['--test', testFile], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
