# Member 1 post-merge wiring contracts

Baseline `c50721dcd7efa3945b7e093a214304d4b2f6e6f9` includes #296, #297,
#298 and #299. This is an isolated, default-denying foundation, not an accepting
composition. No normal runtime, registration, key, grant or ingress is changed.
`domainAttachmentReady=false` remains literal in BFF and infrastructure runtime.

## Awaitable lifecycle: Member 4 listing journal adapter

Exports in `apps/marketplace/server/jobs/listing-lifecycle.ts`:

```ts
createAwaitableListingLifecycle(journal: ListingJournal,
  authority: ListingTicketAuthority):
  (command: ListingCancellation, budget: PhaseBudget) => Promise<ListingTicket>
```

`ListingJournalReference = {ticketId,operationKey,scopeHash}` is immutable and
allocated BEFORE awaiting entry, including ambiguous entry acknowledgement.
`ListingTicketScope = {domain:'MARKETPLACE_LISTING',action:'CLOSE_LISTING',
method:'POST',resource,original}`. `resource` is the exact private Marketplace
`/internal/v1/marketplace/jobs/:jobId/close`; `original` contains publisher,
listing, expected revision and historical session/context/epoch/fence. Operation
identity remains publisher/listing/revision, excluding changing worker evidence.
`scopeHash` includes the exact historical association; it cannot be updated on
takeover. Member 4 must bind separate worker/issuer/audience/environment/restore
evidence to this scope without inserting Auth admission IDs or CANCEL_LOGIN.

Awaited journal methods:

| Method | Required semantics |
|---|---|
| `enter(ref,scope,budget):Promise<void>` | Durable listing namespace guard/capacity before BFF acquisition or listing dispatch. Original-operation idempotency and cross-stage takeover exclusion; no blind retry after lost ACK. |
| `recordListingClosed(ref,scope):Promise<void>` | Non-terminal durable close acknowledgement. Does not settle pending BFF SQL or release capacity. |
| `settle(ref,kind):Promise<void>` | Independently authorized exact-ticket settlement after acknowledged completion/no dispatched business write. Ambiguous journal commit never implies release. |
| `uncertain(ref):Promise<void>` | Retain original ownership/capacity until authorized reconciliation; may need to preserve an ambiguous entry's guard even if entry ACK was lost. |

`ListingTicketAuthority.assertCurrent(scope,ref):void` and
`remainingMs(scope,ref):number` MUST be synchronous local protected snapshots.
Remaining budget is min(phase, permit-minus-measured-margin, initial horizon).
No network/SQL under locked pre-COMMIT checks. An async assertion fails closed.
Journal entry, known-close evidence, terminal settlement and uncertainty are all
awaited **outside** business transaction locks. They have no automatic reset.
There is no timeout-based capacity release; unresolved underlying work retains
its guard even after the response budget ends.

The handler now accepts `enterListing():ListingTicket|Promise<ListingTicket>`;
the three persistence callbacks return `void|Promise<void>` for old fixture
compatibility, and are always awaited. The old synchronous SQLite fixture is
not PostgreSQL evidence for this async port. Actual #297 `PostgresFenceStore`
still requires Auth `AdmissionBinding`; it cannot implement this listing port
by a type cast. Member 4 must supply a listing-specific codec/namespace and
independent authority. No generic accepting adapter is fabricated here.

## Atomic business receipts: Member 1 / Marketplace owner

`apps/marketplace/server/jobs/listing-receipts.ts` exports:

```ts
type ListingReceipt = Readonly<{
  domain: 'MARKETPLACE_LISTING';
  stage: 'BFF_INTENT_COMPLETE' | 'MARKETPLACE_CLOSE';
  ticketId: string; operationKey: string; scopeHash: string; evidenceId: string;
}>;
writeListingIntentReceipt(query: ListingTransactionQuery,
  receipt: ListingReceipt): Promise<void>;
interface MarketplaceListingReceiptWriter {
  writeInCloseTransaction(query: ListingTransactionQuery,
    receipt: ListingReceipt, command: ListingCancellation): Promise<void>;
}
```

`ListingTransactionQuery` is the bounded, authority-checking query closure of
the **already leased business transaction**, never a separate pool/client. BFF
`createListingCancellationStore` captures/validates `ticket.intentReceipt` before
any await. The new awaitable adapter always provides one. During completion it
updates intent and inserts/verifies the immutable receipt before COMMIT on the
same client. Receipt conflict fails closed and rolls both back. There is no
receipt on mere preparation. Legacy fixtures may omit a receipt; that path
does not qualify for the new durable reconciliation composition.

`listing-receipt.sql` is a migration-owner artifact, not a runtime migration.
Runtime needs only SELECT/INSERT on receipts, no UPDATE/DELETE/DDL/ownership.
The fixture provisions these exact rights to its direct restricted LOGIN.
Owner journal capacity must bound all retained stage tickets and receipt growth;
this table's foreign key is association integrity, not a substitute capacity cap.
Retain receipts through unresolved tickets; cleanup requires independent review.

Marketplace owner must implement the other stage receipt inside its actual
OPEN->CLOSED publisher/revision transaction. A separate stage ticket must bind
the same original listing operation; it cannot reuse the BFF completion receipt
as evidence of the remote close or vice versa. Trusted in-process delivery of
the remote receipt context is still required. **No new wire fields are added**
to the existing close endpoint. The BFF cannot write the Marketplace receipt
or create it from HTTP 200. The interface is implemented on BFF only; remote
writer/provisioning awaits its owner.

#297 `PgCommitReceiptLookup` currently reads proposed `jnp_domain_receipt` under
an Auth-scoped ticket. It must not be pointed at the listing table unchanged.
Member 4 needs a listing-scoped reader validating domain/stage/ticket/original
operation/scope/evidence and reading the proper database for each stage. Absence,
permission denial, stale authority, timeout or conflict is UNKNOWN, not rollback.
Positive independently authorized receipts can reconcile a lost ACK; root guard
release requires the full stage set and independent settlement authority. No
automatic retry/reconciliation or unverified terminal projection is added here.

## Auth #296 factory and disclosure

`apps/marketplace/server/auth/shared-domain-attachment.ts` exports
`SharedAuthAttachmentFactory<A,D,B,E>` and `bindSharedAuthAttachment(factory,
{expectedRole,expectedDatabase,bind})`. It delegates to the real Auth-owned
`RecoveryDomainAttachmentFactory.create` signature; there is no pool argument,
fallback driver, new Prisma client or activation switch. The composition must
provide the actual Nest factory from #296, not an Auth runtime imported into
Next. Bindings retain lifecycle, current execution budget and `afterCommit`.
Auth's driver remains responsible for its FINAL disclosure assertion after
COMMIT acknowledgement, pending-work drain, disconnect and client cleanup. A
denial there remains 503 AUTH_UNAVAILABLE / BFF recovery-pending; known COMMIT
is never described as rollback. Pre-transaction authenticated denials remain
401/403. Listing authority is not passed to Auth admission execution.

Discovery, replay, grant reads and attached driver share Auth
`DatabaseService.pool` (max five), counted once per Auth service replica.
Separately inventory revoker, BFF custody/intent, journal/reconciliation,
Marketplace and admin/provisioning pools, including all processes/replicas.
There is no approved measured aggregate capacity or accepting deployment here.

## Evidence and remaining attachment gates

Unit tests exercise browser allowlists, async lifecycle ordering, lost entry /
settlement ACK and local-only authority using doubles. Real listing tests use
restricted PostgreSQL LOGINs and prove receipt+intent rollback atomicity while
the independently committed Marketplace listing remains CLOSED and pending.
The existing Auth/BFF/TLS suite is separate from those fixture authorities.

Local checks: **127** BFF unit/regression tests, **22** admission-UI tests,
**25** listing HTTP/PostgreSQL groups and **25** Auth/BFF/TLS groups passed;
typecheck, zero-warning lint and production build passed. This does not claim
real PostgreSQL execution of the new listing-journal adapter: its new async
port is tested with doubles, while the listing HTTP fixture still uses the
SQLite journal under synthetic listing authority.

Member 2/4 still need to review the browser custody/permission policy, numeric
readiness/retention limits, remote Marketplace receipt attachment, listing
journal codec/authority/lookup, bounded awaited-journal operations and measured
capacity/deadlines; then joint real runtime verification and explicit
environment-specific activation approval. None follows from merging this PR.
