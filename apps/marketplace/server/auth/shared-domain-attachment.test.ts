import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindSharedAuthAttachment } from './shared-domain-attachment.ts';
test('Auth composition delegates to #296 factory with no second pool and preserves final disclosure binding', () => {
  let permission = true, creates = 0;
  const binding = { lifecycle: {}, executionBudget: { remainingMs: () => 500 }, afterCommit() { if (!permission) throw Error('Disclosure denied'); } };
  const factory = { domainAttachmentReady: false as const,
    create(options: { expectedRole: string; expectedDatabase: string; bind(a: string, d: number): typeof binding }) {
      creates++; assert.deepEqual(Object.keys(options).sort(), ['bind', 'expectedDatabase', 'expectedRole']);
      return { bind: options.bind };
    } };
  const attachment = bindSharedAuthAttachment(factory, { expectedRole: 'auth_runtime', expectedDatabase: 'disposable', bind: (a: string, d: number) => { assert.equal(a, 'original'); assert.equal(d, 500); return binding; } });
  const actual = attachment.bind('original', 500); assert.equal(actual, binding); assert.equal(creates, 1);
  actual.afterCommit(); permission = false; assert.throws(() => actual.afterCommit());
});
