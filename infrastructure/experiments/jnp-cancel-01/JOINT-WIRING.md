# Awaited PostgreSQL joint attachment - review only

PR #303 is rebased onto main `3683fc216d9478619358b2176dbbe8a030ab6f95`, including
#300 `a24c531` and #302 `3683fc2`. Root and existing worktrees/stashes were preserved.
The prior #303 synchronous Auth/SQLite limitation is resolved for this experiment.
`domainAttachmentReady:false` and every normal runtime deny gate remain unchanged.

## Auth composition and ownership

`src/domain/awaitable-recovery.mjs` consumes the actual compiled #302 exports via
`loadMemberHooks`: `bindAwaitableRecoveryLifecycle`, `createPostgresRecoveryJournal`
and `snapshotRecoveryReceipt`. Its stores implement `RecoveryPostgresJournalStore`;
the journal/local callbacks implement `RecoveryAwaitableJournal` and
`RecoveryLocalAuthority`. The actual factory creates a `RecoveryDriverLifecycle`.

The immutable original Claim, ticket/invocation IDs, V2 business key, exact scope
hash and receipt reference are captured before any awaited entry. The #300
`bindSharedAuthAttachment` forwards the COMPLETE binding, including receipt, to
#296/#302 `RecoveryDomainAttachmentFactory`. Discovery, grant/replay reads and
the native driver share the real DatabaseService's one five-connection Auth pool.
Neither Next nor the composition creates a second Auth driver pool.

#302's driver awaits durable entry before acquisition and invokes its actual
`writeRecoveryReceipt` on the SAME cancellation transaction/client as the fence,
reservation/attempt changes and session revocation. Its synchronous native
pre-COMMIT validation is unchanged. It records native ACK truth before awaiting
external journal settlement. Cleanup precedes final budget/disclosure/budget
checks. Known COMMIT never becomes rollback if persistence/disclosure fails.

`AuthCommitReceiptLookup` validates dedicated Auth domain/stage, exact original
reference, ticket/key/scope/evidence and `auth-cancel` stage. Missing receipts mean
UNKNOWN; listing/BFF stages and altered references deny. Independent lookup and
settlement authority remain required, default-denying if omitted. Operator
reconciliation uses a separately authenticated restricted store/caller and never
replays cancellation or resets private receiver capacity.

## Awaited BFF custody transaction journal

Admission custody previously exposed synchronous-only persistence callbacks.
The additive interface now permits awaited entry, terminal settlement and
uncertainty. Existing synchronous providers remain compatible. Only persistence
is awaited: row-lock, mutation, native pre-COMMIT and disclosure checks reject
thenables. No await intervenes between final local validation and COMMIT dispatch.

`src/domain/awaitable-custody.ts` allocates a fresh PostgreSQL ticket for each BFF
transaction while retaining the original business Claim/association. It enters
before pool acquisition and settles only after native ACK. An optional receipt
writer receives the bounded SAME leased transaction query, so BFF custody updates
and `bff_jnp_receipt` commit or roll back together. This is SQL work, not a remote
authority callback inside a locked validation check. An independent read-only
LOGIN reads the exact receipt after ACK, avoiding reuse of a still-leased BFF
connection. Unknown ACK/journal failure retains external guard and private
quarantine. External settlement never resets private quarantine automatically.

This additive BFF contract and new candidate receipt artifact require Member 1
review as part of #303. No normal BFF runtime selects an accepting provider.

## Listing persistence retained

The listing codec/journal remains strictly separate from AdmissionBinding and
CANCEL_LOGIN. Awaited root tickets retain ownership/capacity while the distinct
Marketplace receipt stage and BFF intent are pending. Non-terminal close evidence
cannot become rollback. The optional in-process JobPublication.close attachment
writes closure and its receipt on one bounded PostgreSQL transaction. Exact
positive dual-receipt lookup plus independent current authority permits leased
reconciliation without another close. No approved cross-process receipt-context
wire, live issuer, CSRF/session custody or production grant is fabricated.

## Observed verification

| Executed check | Passed |
|---|---:|
| Experiment unit | 42 |
| Dependency compatibility | 11 |
| Existing restricted PostgreSQL fixtures | 12 |
| PostgreSQL-only Auth/BFF combined | 18 |
| Persistence/native HTTPS | 13 |
| PostgreSQL listing-journal | 5 |
| Marketplace regressions in owned UTF-8 DB | 46, including nested cases |
| BFF unit/regression | 132 |
| Listing HTTP/PostgreSQL | 25 |
| Auth/BFF/TLS | 25 |
| Auth unit | 884 in 60 suites |
| Auth HTTP | 86 in 9 suites |
| Auth, Marketplace service and BFF builds | Passed |
| Typechecks, lint, dependency tree and diff checks | Passed |

The combined suite has NO SQLite imports, construction or fallback. Both Auth and
BFF external transaction settlement use real PostgreSQL; listing-journal tests
also use real PostgreSQL. The 12 older low-level PostgreSQL fixtures and historical
unit/dependency fixtures still exercise SQLite separately. They are retained
regression coverage, NOT the current combined settlement implementation.

The 18 combined cases cover normal exact completion, cleanup-time expiry and
revocation, immediate pre-COMMIT expiry/atomic rollback, lost/pending/late Auth ACK,
independent revocation, concurrent ownership, held entry, held settlement with no
remaining Auth row locks, failed journal recovery, lost BFF completion ACK/private
quarantine, ACL separation, lost entry ACK, atomic receipt conflict and a real
control-row wait with separately committed grant revocation. Newly retained
Auth receipts use the EXACT #302 seven-column artifact; no old evidence layout is
silently adopted, altered or erased. Legacy synthetic receipt tests supply all
required fields explicitly and remain labelled fixtures.

Authority decisions, provisioning, issuer keys, clock-forward fault offsets and
ACK/cleanup faults are synthetic fixture controls. Real clocks/RS256/SQL/locks/
receipts are exercised, but receiver timing markers in the combined flow remain
in-process instrumentation. Separate databases share ONE owned cluster; that is
not independent physical restore protection. The separate TLS suite remains a
distinct evidence layer, not deployed end-to-end acceptance.

Fixture fixes during verification used the Auth package's pg.Pool for Prisma's
revoker adapter, valid inventory categories, and ACTIVE/UNCERTAIN unresolved states
after failed journal settlement. Generated Prisma client header lint was normalized
using the existing formatter rule locally; no generated files/configuration are
committed. Initial failed runs are not counted as passing evidence.

## Remaining review and activation prerequisites

1. Members 1/2/4 review the new BFF awaited hooks, SQL-only receipt callback,
   cross-stage original identity, owner-applied artifacts and least-privilege role
   matrix. This isolated implementation is not permission to provision production.
2. Jointly agree positive listing no-write/duplicate recovery, authenticated
   Marketplace receipt-context delivery, real session/disclosure/CSRF custody and
   listing issuer/grant registration. Browser custody/replacement-readiness policy
   and accepting delivery remain separate contracts.
3. Supply independently protected, rollback-resistant restore/settlement authority,
   named provisioning/key operators, physical backup-domain fencing and recovery
   of private quarantined capacity. Restored data must not authorize itself.
4. Measure journal/pool/SQL/application/ingress deadlines, settlement margins and
   complete replica-wide/shared-workload capacity. Experiment inventory now counts
   twelve configured connections including journal/operator/receipt-reader pools;
   that is a fixture inventory, not approved cluster capacity. No deadline extension
   or observer horizon releases unresolved work.
5. Complete joint negative/uncertain-outcome verification in the explicitly named
   environment, final scoped security review and explicit activation approval.

Worker daemon startup, createDomainRuntime, normal Auth/BFF providers and all
production gates remain denying. No shared services, migrations, grants, cleanup,
session retirement, browser delivery, production routing or deployment is enabled.
No security audit is started by this implementation.
