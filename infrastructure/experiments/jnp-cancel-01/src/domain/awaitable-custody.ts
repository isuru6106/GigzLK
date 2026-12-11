import { randomUUID } from 'node:crypto';
import type {
  CustodyTransactionLifecycle,
  CustodyTransactionContext,
  CustodyTransactionHooks,
} from '../../../../../apps/marketplace/server/auth/postgres-admission-custody.ts';
import type { Claim } from '../../../../../apps/marketplace/server/auth/ports.ts';
import {
  copyScope,
  type PostgresFenceStore,
  type Ticket,
  type Evidence,
} from './postgres-fence.ts';
export interface CustodyLocalAuthority {
  remainingMs(context: CustodyTransactionContext, ticket: Ticket): number;
  validate(
    context: CustodyTransactionContext,
    ticket: Ticket,
    stage: string,
  ): void;
  assertDisclosure(context: CustodyTransactionContext, ticket: Ticket): void;
}
// Explicit composition only. Default-denying store/authority remain effective.
export function createAwaitableCustodyLifecycle(
  store: PostgresFenceStore,
  original: Claim,
  authority: CustodyLocalAuthority,
  confirmed: (ticket: Ticket, outcome: Evidence) => Promise<void>,
): CustodyTransactionLifecycle {
  const scope = copyScope(original),
    validate = authority.validate.bind(authority),
    remaining = authority.remainingMs.bind(authority),
    disclose = authority.assertDisclosure.bind(authority);
  return Object.freeze({
    async enterTransaction(context: CustodyTransactionContext) {
      if (
        !context.claim ||
        JSON.stringify(copyScope(context.claim)) !== JSON.stringify(scope)
      )
        throw Error('Original custody claim mismatch');
      const id = randomUUID();
      let ticket: Ticket;
      try {
        ticket = await store.enter({
          ticketId: id,
          invocationId: id,
          stage: `bff-${context.operation}`,
          original: scope,
        });
      } catch (error) {
        const prior = await store.read(id);
        if (prior) await store.uncertain(prior);
        throw error;
      }
      const receipt = {
        ticketId: id,
        operationKey: ticket.operationKey,
        scopeHash: ticket.scopeHash,
        evidenceId: `bff:${id}`,
      };
      const hooks: CustodyTransactionHooks = Object.freeze({
      remainingMs: () => remaining(context, ticket),
        afterRowLock: () => validate(context, ticket, 'AFTER_ROW_LOCK'),
        beforeFinalMutation: () =>
          validate(context, ticket, 'BEFORE_FINAL_MUTATION'),
        beforeCommit: () => validate(context, ticket, 'BEFORE_COMMIT'),
        async writeReceipt(query) {
          await query(
            'INSERT INTO bff_jnp_receipt(ticket_id,operation_key,scope_hash,evidence_id) VALUES($1,$2,$3,$4)',
            Object.values(receipt),
          );
        },
        async settleTransaction(outcome) {
          const evidence: Evidence = {
            kind:
              outcome === 'COMMIT_CONFIRMED'
                ? 'COMMIT_CONFIRMED'
                : 'ROLLBACK_CONFIRMED',
            evidenceId:
              outcome === 'COMMIT_CONFIRMED'
                ? receipt.evidenceId
                : `bff:${id}:${outcome}`,
          };
          await confirmed(ticket, evidence); // Independent native/receipt proof outside locks.
          await store.confirm(ticket, evidence, 'bff:driver');
        },
        afterCommit: () => disclose(context, ticket),
        uncertain: () => store.uncertain(ticket),
      });
      return hooks;
    },
  });
}
