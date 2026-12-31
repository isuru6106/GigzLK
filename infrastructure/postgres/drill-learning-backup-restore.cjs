'use strict';
const args = process.argv.slice(2);
if (args.includes('--check-readiness')) {
  if (args.length !== 2 || args[0] !== '--check-readiness') {
    console.error('INVALID_ARGUMENT'); process.exitCode = 2;
  } else require('./backup-operational-readiness.cjs').cli([args[1]]);
} else void require('./learning-drill-support.cjs').cli(true);
