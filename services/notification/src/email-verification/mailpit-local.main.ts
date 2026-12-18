import { runNotificationWorker } from './worker-runner';
void runNotificationWorker('MAILPIT_LOCAL').catch(() => {
  console.error('Isolated Mailpit worker unavailable');
  process.exitCode = 1;
});
