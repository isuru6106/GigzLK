import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { AuthCommitReceiptLookup } from '../src/domain/auth-receipt-lookup.ts';
import type { Ticket } from '../src/domain/postgres-fence.ts';
function fixture() {
  const ticket: Ticket = {
    ticketId: randomUUID(),
    invocationId: randomUUID(),
    ownerFence: 1,
    stage: 'auth-cancel',
    operationKey: 'a'.repeat(64),
    scopeHash: 'b'.repeat(64),
    epoch: randomUUID(),
    state: 'UNCERTAIN',
    evidenceId: null,
    attempts: 1,
    manualReview: false,
    scope: {
      jobId: randomUUID(),
      fence: 1,
      binding: {
        callerIssuer: 'urn:test:bff',
        serviceAudience: 'urn:test:bff-service',
        application: 'MARKETPLACE',
        contextBinding: 'fixture-context',
        operationId: 'fixture-operation',
        bffEpoch: 'fixture',
        selectionGeneration: 0,
        operationFence: 0,
        admission: {
          namespaceId: randomUUID(),
          epoch: randomUUID(),
          attemptComponent: randomUUID(),
        },
      },
    },
  };
  const b = ticket.scope.binding;
  const row = {
    operation_key: ticket.operationKey,
    scope_hash: ticket.scopeHash,
    evidence_id: `auth:${ticket.ticketId}`,
    domain: 'AUTH_ADMISSION_CANCEL',
    stage: 'AUTH_CANCEL',
    auth_reference: {
      callerIssuer: b.callerIssuer,
      audience: 'MARKETPLACE',
      contextBinding: b.contextBinding,
      namespaceId: b.admission.namespaceId,
      epoch: b.admission.epoch,
      attemptComponent: b.admission.attemptComponent,
    },
  };
  let rows = [row],
    reads = 0;
  const pool = {
    async query() {
      reads++;
      return { rows };
    },
  } as unknown as Pool; // Explicit driver double; real SQL cases are separate.
  return {
    ticket,
    row,
    pool,
    missing() {
      rows = [];
    },
    reads: () => reads,
  };
}
test('Auth receipt absence is UNKNOWN and requires independent lookup authority', async () => {
  const f = fixture();
  f.missing();
  await assert.rejects(
    new AuthCommitReceiptLookup(f.pool).lookup(
      f.ticket,
      new AbortController().signal,
    ),
  );
  assert.equal(f.reads(), 0);
  assert.deepEqual(
    await new AuthCommitReceiptLookup(f.pool, () => {}).lookup(
      f.ticket,
      new AbortController().signal,
    ),
    { status: 'UNKNOWN' },
  );
});
test('Auth receipt lookup denies listing/BFF stages and wrong original Auth references', async () => {
  const f = fixture(),
    lookup = new AuthCommitReceiptLookup(f.pool, () => {});
  for (const stage of ['listing-root', 'bff-complete'])
    await assert.rejects(
      lookup.lookup({ ...f.ticket, stage }, new AbortController().signal),
    );
  assert.equal(f.reads(), 0);
  f.row.auth_reference.contextBinding = 'replacement-context';
  await assert.rejects(lookup.lookup(f.ticket, new AbortController().signal));
});
test('exact Auth receipt remains positive commit evidence and denied freshness never becomes rollback', async () => {
  const f = fixture();
  let current = true;
  const lookup = new AuthCommitReceiptLookup(f.pool, () => {
    if (!current) throw Error('Revoked');
  });
  assert.deepEqual(
    await lookup.lookup(f.ticket, new AbortController().signal),
    {
      status: 'SETTLED',
      evidence: { kind: 'COMMIT_CONFIRMED', evidenceId: f.row.evidence_id },
    },
  );
  current = false;
  await assert.rejects(lookup.lookup(f.ticket, new AbortController().signal));
});
