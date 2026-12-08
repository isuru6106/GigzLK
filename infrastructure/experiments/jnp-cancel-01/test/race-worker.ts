import { parentPort, workerData } from 'node:worker_threads';
import { ExperimentFence } from '../src/fence.ts';
const fence = new ExperimentFence(workerData.file, 'JNP-CANCEL-01', 'epoch1', () => 0);
const permit = fence.issue({ operationId: 'race', invocationId: 'invoke', ownerFence: 1 }, 'epoch1', 1000);
parentPort!.postMessage('ready');
parentPort!.once('message', () => {
  let result = false;
  try {
    if (workerData.action === 'entry') fence.enterTransaction(permit);
    else fence.transition('epoch1', 'epoch2');
    result = true;
  } catch { /* SQLite contention or changed authority denies; never wait under app locks. */ }
  fence.close(); parentPort!.postMessage(result);
});
