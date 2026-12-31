# Crew owner associations and gza1/gzc1 persistence

Base: `origin/main 82ca3e7`, including #419/#421. Unmounted owner implementation;
no migration promotion, caller/key/grant provisioning, receiver or transport
attachment, production acceptance or environment activation. Existing normal
Contract migration plan/startup/readiness remain unchanged.

## Owner chain and token domains

The [ratified design](../api/member2-marketplace-shift-crew-receiver-schema-v1.md)
defines **gza1 as the assignment reference**, not an Application token. Application
ID and its captured native revision remain separate fields. The implementation
does not silently change that contract to match the shorthand PR description.

| Link | Verifying source / sole writer |
| --- | --- |
| Shift -> Job/current version | Member 2 Marketplace [#421 source](../../services/marketplace/src/shift-source.ts) verifies exact gzs1/native version/Job/epoch. Marketplace alone issues/persists shift versions. Operations schedules remain unrelated. |
| Job -> Application -> accepted Offer | Trusted Marketplace owner adapter resolves current Job eligibility, persisted Application/Offer relationship and the retained accepted Offer handoff. Contract reuses `acceptedOfferSnapshot` and compares all Job/Application/Offer IDs/revisions and actual parties. Crew invitation acceptance is never Worker Offer consent. |
| Accepted Offer -> native Contract/assignment | Contract reads the already committed immutable `accepted_contract` row and canonical payload. This component never creates a Contract, assignment, Application, Offer or worker acceptance. |
| Native assignment / accepted Contract revisions | Contract generates independent 32-byte canonical unpadded base64url `gza1.` / `gzc1.` references, retained against actual IDs/parties, accepted payload, native integer versions and owner epoch. Current immutable native versions are both 1; no conversion of numeric 1 into a token. |
| Original Crew operation association | Owner-authorized Contract writer retains full verified caller namespace, exact nine-field work, immutable command, all shift/Job/Application/Offer/native references, token pair and writer grant audit references. Exact retries recover original evidence, changed bindings conflict. |

Native accepted Application revision can differ from its later live revision;
compare against the retained accepted snapshot, never silently rewrite history.
New associations need exact current shift/Job version, Job OPEN, native accepted
Worker consent and a current original requester/delegation/resource grant. Token
possession, profile facts, sessions alone or an existing association grant nothing.

## Separately invoked additive SQL

[crew-migrations/001_owner_associations.sql](../../services/contract/crew-migrations/001_owner_associations.sql)
is outside normal migration directories/plans. Its independent
[applyCrewAssociationMigrations](../../services/contract/src/crew-migrations.ts)
validates the four base migrations under their schema advisory lock, then applies
the additive schema/ledger atomically with canonical checksums. Reruns are
idempotent; mismatched history/stray objects fail without adopting them. Promotion
and table/index/FK locking require a separate rollout review. No old SQL changed.

The new schema retains the reviewed proposal's local composite FK/token domains
and canonical accepted-snapshot trigger, adds an exact command/work association,
owner operation receipts and append-only decision history. Control defaults:
disabled, no epoch, zero retained operation/decision budgets. No grants, TTL,
cleanup worker, token reissue or legacy-row backfill is installed. Independent
restore authority is not supplied by a restored local control row.

## Exact internal owner exports and admission

[CrewAssociationStore](../../services/contract/src/crew-associations.ts) exports:

- `associate(proof,command,signal?)`, command exactly
  `{work,shift,applicationId,applicationRevision,offerId,offerRevision}`; `work`
  uses the ratified nine fields; `shift` is #421's exact six-field reference.
- `lookup(proof,work,signal?)`: original-scope historical disclosure only.
- `record(proof,{work,state},ownerProof,signal?)`: evidence-backed PENDING,
  UNKNOWN or REJECTED only. Callers cannot submit CONFIRMED; it is generated
  only by an atomic, fully validated association/token/decision transaction.
- `newCrewOwnerToken('ASSIGNMENT'|'CONTRACT')`: generation/syntax only, no authority.

These are typed owner ports, **not mounted API schemas or receiving grants**.
`CrewAssociationAuthority` defaults deny and must independently verify registered
caller/subject/receiving audience/current key, actor/delegation, purpose, exact
operation/resource, immutable grant ID/version/expiry and protected current epoch.
Internal WRITE/READ_HISTORY/RECORD/REJECT labels are not installed Auth/Contract
permissions. WRITE must match the original requester actor; a historical worker
with a different actor uses lookup, not fresh writer impersonation.

`CrewAssociationSources.prepare` resolves real owner facts outside SQL locks:
exact shift, persisted accepted Offer, Job OPEN, source/policy revision and an
owner-supported fence ID/version bound to the entire original command, including
Crew request/invitation/role facts. Parsing/equality alone verifies no proof.
The accepting adapter must explicitly map trusted fixed owner errors; raw or
unclassified provider/service-proof failures stay sanitized unavailable.

Synchronous `requireCurrent(phase,immutableEvidence,ownerEvidence?)` must validate
independent current grants, original resource/delegation, revocation and settlement
fence after each wait, immediately before COMMIT and after connection cleanup.
No network I/O under locks, shared mutable request slot or stale-positive fallback.
There is no accepting registration, durable cross-service fence implementation or
revocation/restore distributor in this PR; missing ones must keep admission denied.

## Outcomes, history and uncertainty

| Result | Required committed evidence |
| --- | --- |
| CONFIRMED | Exact native Contract/assignment and accepted snapshot, token registry, original association and matching owner confirmation decision in the same transaction. The SQL decision guard requires the association. |
| PENDING | Verified, independently issued owner receipt for the original work and a committed first nonterminal owner decision. Not a local Crew lease or an absence result. |
| UNKNOWN | A retained original owner receipt/decision plus independently verified owner uncertainty evidence; cannot be the first decision or be inferred from timeout/missing/denied lookup. |
| REJECTED | Independently verified owner receipt with exact work/policy/epoch and a durable no-late-confirmation fence. The immutable terminal row blocks future associations; terminal states cannot flip. |

`verifyDecision(ownerProof,work,state,signal)` must authenticate the current owner
evidence issuer/resource and durable fence through an approved registry/proof
adapter. Receipt metadata, sourceOwner strings, UUIDs or `noLateConfirmation:true`
are not proof by themselves. No raw proof/credential is persisted. Stored receipt
and grant references are server-private audit evidence, not new wire fields.

Output reuses exact `AssignmentOutcome`: original work, status, and only for
CONFIRMED the four agreed confirmation fields. Historical READ_HISTORY is required
for disclosure, including successful write responses/retries; current eligibility
alone cannot disclose history. Original Job closure/source outage does not rewrite
history or require replaying fresh owner preparation. Revoked disclosure still
denies. A replayed older receipt returns the current authorized outcome, not a
regressed decision. Missing/unverifiable evidence remains unavailable/unresolved.

Default errors: 400 INVALID_REQUEST, coarse 403 FORBIDDEN, concealed missing/foreign
404 NOT_FOUND, authorized stale/changed 409 CONFLICT, unavailable/capacity/deadline/
uncertain settlement 503 DOMAIN_UNAVAILABLE. Only verified native SESSION_INVALID
may yield user 401; service-proof failures never do. No raw DB/provider text.

Owner writes serialize on the local control row; pending remote checks happen
before it. DB time is read after lock acquisition. The component has a monotonic
<=3000ms caller horizon, retained admission capacity until underlying settlement,
150ms lock and <=850ms/remaining statement ceilings. These are bounded component
ceilings, not implemented full #419 transport phase/global quotas. The host must
bound its pool and provide independent authority effective through settlement.
Commit submission/lost ACK is uncertain: discard connection, preserve original
operation and reconcile under fresh authority. No automatic retry or replacement.

## Privilege / test evidence boundary

Tests exercise separate restricted writer and SELECT-only historical LOGINs. The
writer can INSERT only new owner tables and UPDATE the control counter; it cannot
create native Contracts, change enable/epoch configuration, delete evidence or do
schema DDL. Lookup cannot read native terms/token-registry snapshots, write, or
read Marketplace's separate schema. Fixture table-wide grants are not a final
query/column/default-ACL deployment packet; Member 4 approval remains separate.
No new role privileges/defaults are installed outside disposable test schemas.

The native test uses real Marketplace Job/Application/Offer acceptance, #421 shift
issuance/lookup, native Contract creation and PostgreSQL persistence. These owner
components use separate pools/schemas in one disposable database. Principals,
registration/delegation/current-authority and receipt/fence registries are explicit
synthetic operator fixtures, not live Auth sessions or independently protected
cross-process restore evidence. No browser custody or live transport is claimed.

Contract `npm test` includes standalone owner-port/token/admission checks.
After installing/building Marketplace with its unchanged lockfile, run Contract
`npm run test:crew-native` using an owned loopback database URL ending in
`gigzlk_contract_transport_test`. Contract CI now explicitly builds that native
dependency and runs this suite. It applies migrations only to fresh random fixture
schemas and cleans all owned schemas/roles/pools on exit; an outer runner owns
and removes the disposable container by exact identity/ownership label.

Production SQL promotion, actual receiver/key/grant registration, measured capacity,
least-privilege query/column rollout, protected cross-owner fencing/restore and
joint multi-process failure evidence remain prerequisites. No receiver is mounted.
Crew AssignmentTransport.submit/lookup still throw; DOMAIN_ATTACHMENT_READY=False,
CHAT_REDACTION_RELAY_ENABLED=false, Learning 005_read_locks.sql, Admin, normal
migrations/startup, existing grants and production defaults remain untouched.

## Verification for this revision

Passed: 44 Contract service tests, 18 native association PostgreSQL tests,
9 Contract runtime tests, 133 Marketplace service tests and 9 Marketplace runtime
tests. Contract/Marketplace builds, TypeScript checks, scoped lint, new CJS syntax
checks and whitespace checks passed. Disposable PostgreSQL containers were removed.
Hosted checks are reported separately on the Draft PR; local fixtures do not
establish production authority or deployment approval.
