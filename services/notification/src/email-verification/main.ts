import { runNotificationWorker } from './worker-runner';
void runNotificationWorker().catch(() => {
  console.error('Local notification worker exited unsuccessfully');
  process.exitCode = 1;
});
