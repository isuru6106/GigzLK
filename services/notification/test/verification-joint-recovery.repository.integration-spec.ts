import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';
import { describe, expect, it, jest } from '@jest/globals';

jest.setTimeout(90000);
describe('synthetic broker/provider fault-injection acceptance harness', () => {
  it('passes isolated restart, uncertainty and recipient-authority drills', async () => {
    const result = await promisify(execFile)(
      process.execPath,
      [
        '--test',
        '--test-concurrency=1',
        '--test-timeout=30000',
        resolve('test/notification-joint-recovery.cjs'),
      ],
      {
        env: process.env,
        timeout: 80000,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
      },
    );
    expect(result.stdout).toMatch(/(?:pass|passed) 10/);
    expect(result.stdout).toMatch(/(?:fail|failed) 0/);
  });
});
