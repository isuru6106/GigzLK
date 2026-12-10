# Auth awaitable journal and atomic ticket receipt

Baseline: main `c50721dcd7efa3945b7e093a214304d4b2f6e6f9`, including
#296/#297/#298/#299. Interface review: Member 1 #300
`f4f4079f65ecda31590a5256ac3f3f8c052bb6f9`, source-only, not merged here.
No applicable AGENTS.md was found. Existing checkouts/stashes remain untouched.

## Review verdict and boundaries

PASS for #300's reviewed isolated Auth interface/proposal scope. Its structural
`SharedAuthAttachmentFactory` delegates to `RecoveryDomainAttachmentFactory.create`,
without a second Auth pool or a Next import of the Nest runtime. Its generic binding
forwards lifecycle, current budget, disclosure and additional receipt metadata intact.
Auth owns the actual DatabaseService pool, native COMMIT and final post-cleanup barrier.

The browser proposal requires exact original Auth cancellation, independently durable
BFF disabling/completion and fresh disclosure before success. Replacement requires
SEPARATE current replacement permission, readiness version/expiry and atomic handoff;
cancellation alone, missing results or browser selectors cannot authorize replacement.
Readiness issuer/lifetime, custody cookie/CSRF implementation, account deletion and
terminal retention remain joint decisions. No browser wire/endpoint acceptance is
inferred from this static support. BFF CANCEL_ADMISSION maps to scoped Auth CANCEL_LOGIN;
their identities/grants remain independently checked. Listing CLOSE_LISTING uses neither.

## Exact Auth exports

| Export / path under services/auth/src/recovery-runtime | Composition contract |
| --- | --- |
| `RecoveryDomainAttachmentFactory` / `recovery-domain-attachment.ts` | Existing explicit, unregistered factory using DatabaseService's shared pool; captures optional `receipt` with the binding. |
| `RecoveryDriverLifecycle` / `recovery-driver.ts` | Entry, settlement and uncertainty may return promises. Resource checks and native pre-COMMIT validation remain synchronous. Existing synchronous bindings remain supported. |
| `bindAwaitableRecoveryLifecycle`, `RecoveryAwaitableJournal`, `RecoveryLocalAuthority`, `RecoveryJournalReference` / `recovery-awaitable-lifecycle.ts` | Snapshots original Auth/grant context and preallocated receipt/ticket. Awaits durable entry once, before pool acquisition; awaits settlement after native ACK. Local permit/disclosure remains synchronous and separately current. |
| `createPostgresRecoveryJournal`, `RecoveryPostgresJournalStore` / `recovery-postgres-journal.ts` | Structural adapter to real #297 PostgresFenceStore; validates exact Auth original scope against its BFF admission binding, invocation, historical fence, operation key and scope hash. Uses no copied journal SQL. Optional separately authenticated operator store handles reconciliation; absent operator denies. |
| `RecoveryReceipt`, `snapshotRecoveryReceipt`, `writeRecoveryReceipt` / `recovery-receipt.ts` | Immutable `{ticketId,operationKey,scopeHash,evidenceId}`. Actual driver writes/verifies receipt on the SAME cancellation transaction/client. Exact original fence must exist; mismatch aborts the transaction. No separately committed receipt or missing-as-rollback inference. |

Member 4 allocates the original `auth-cancel` entry (ticketId, invocationId, original
BFF Claim) and matching receipt reference BEFORE awaiting entry. `operationKey` is
its V2 stable business identity; `scopeHash` is its exact historical Claim hash.
Neither is the Auth lifecycle's separate six-field operationId, a grant or authority.

Composition order, in the Auth process:

1. Construct `createPostgresRecoveryJournal(writerStore, entry, authenticatedCaller,
   {store: operatorStore, caller: independentlyAuthenticatedOperator})` using actual
   #297 stores, independent local authority and distinct restricted LOGIN pools.
   Omit the operator argument to deny reconciliation. Never give journal writers
   operator INSERT privileges just to make reconciliation work.
2. For the admitted authorization, call `bindAwaitableRecoveryLifecycle({...authorization,
   invocationId:entry.invocationId,ownerFence:entry.original.fence}, receipt, journal,
   localAuthority)`. The local authority supplies current min(phase, permit minus
   measured margin, initial horizon), resource validation and independent disclosure.
   Auth still checks real current worker grants under C/G locks. Local authority
   does not fabricate grant admission or replace those checks.
3. Return the complete binding from the factory's `bind` callback. #300 may forward
   that same binding structurally. Pass the created attachment only via the existing
   server-local fifth execute argument. Never strip `receipt` from this new binding.
4. Fresh operator proof supplies `{operationId,kind,evidenceId}`; these selectors alone
   grant NOTHING. The independently current PostgresFenceStore settlement authority
   must accept exact caller/ticket/evidence on every operator attempt. Wrong/absent
   proof, lookup failure or absent receipt preserves the original operation.

## SQL, ordering and failure semantics

`services/auth/sql/recovery-domain-receipt.sql` is an explicit isolated migration-owner
artifact, NOT a Prisma migration or startup hook. It extends the #297 proposed
four-column receipt layout with constrained Auth domain/stage/original-reference
columns; Member 4 must use this exact owner-reviewed layout for the NEW owned Auth
fixture. Do not run CREATE IF NOT EXISTS against an older layout or silently migrate
existing evidence. Runtime receives SELECT/INSERT only, with no DDL/UPDATE/DELETE/
TRUNCATE rights; trigger-retained receipts have no automatic expiry. Existing #297
read-only lookup remains column-compatible; it must read the correct Auth database
under independently current authority. A listing receipt is not an Auth receipt.

Journal entry is awaited before Auth acquisition. Domain writes and receipt INSERT
share the already bounded transaction. No async journal/authority I/O occurs in the
locked final-mutation/pre-COMMIT checks; native COMMIT follows synchronous validation
without an intervening await. Native ACK is recorded BEFORE awaiting journal
settlement, so journal failure cannot turn confirmed commit into rollback. Unknown
ACKs retain the original ticket and local quarantine. Uncertainty recording follows
client cleanup; socket closure is never settlement proof.

The driver waits for cleanup, then checks current budget/disclosure/budget immediately
before returning. Held entry/journal work retains local capacity until it settles;
the receiver's existing deadline may withhold the response sooner without cancelling
or replacing durable work. Missing/unavailable journal settlement cannot disclose
success. Under-lock denial/late disclosure remain 503 AUTH_UNAVAILABLE; pre-transaction
proof/registration denials retain 401/403. Known native COMMIT stays COMMIT_CONFIRMED.
No retry, replacement, credential replay or private capacity reset is added.

## Verification and next dependency

The owned PostgreSQL harness loads the ACTUAL #297 store and receipt reader and the
new compiled Auth adapter. It creates separate disposable Auth/journal databases and
direct restricted Auth runtime, journal writer and operator LOGINS. It covers held
entry (no premature Auth mutation), receipt+cancellation rollback/conflict, lost entry
ACK, real Auth COMMIT receipt recovery after lost ACK, held/failed journal settlement,
no Auth row locks during post-ACK journal wait, cleanup-time disclosure revocation,
immutable receipt ACLs and writer/operator INSERT separation.

Owner authority, clocks and injected ACK/cleanup faults are synthetic. Separate
databases in ONE disposable cluster do not prove independently protected backups or
restore authority. Test-only operator authorization does not provision real grants.
Normal AppModule/controller wiring, RecoveryRestoreAuthority and all domain readiness
remain default-denying. No normal receipt table, worker daemon or environment switch
is activated. Member 4 must attach its protected local permit/disclosure authority and
Member 1's BFF path, jointly measure journal/pool/deadline/receipt retention budgets,
review receipt/role provisioning and verify all failure paths before any explicit
environment-specific unlock. Browser custody/replacement readiness remains separate.
