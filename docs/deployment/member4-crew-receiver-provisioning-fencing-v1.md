# Member 4 review: Crew receiver provisioning and fencing v1

Status: **REVIEW REQUIREMENTS — NO PROVISIONING OR ACTIVATION APPROVAL**.
Baseline: `origin/main 56a3e7a` (through #416/#417). Member 2's decision tables
below are **PENDING MEMBER 1 / MEMBER 4 JOINT RATIFICATION**; this update does not
record Member 4 approval of those new choices.
Review of [Member 2 receiver/schema proposal](../api/member2-marketplace-shift-crew-receiver-schema-v1.md),
especially its receiver-scope and ratification-table sections.
The [ratification ledger](phase2-ratification-ledger-v1.md) records design positions,
not acceptance. This is a checklist for the future adapter, not permission to build
an accepting transport against unratified interfaces or to apply proposal SQL.

## Required receiver ratification before transport implementation

- [ ] Members 1/2/4 ratify exact receiving schema and durable association ownership.
  Marketplace supplies shift/Job source; Contract retains the owner-authorized
  immutable association and token binding. No BFF/Crew-created owner association.
- [ ] Ratify the proposed issuer/subject `urn:gigzlk:local:service:crew-dispatch`,
  Contract audience `urn:gigzlk:local:contract` and independently registered public
  keys. Auth audience `urn:gigzlk:local:auth` permits session check only; it grants
  no Contract resource action or receiving registration.
- [ ] Ratify `RESOLVE_CREW_OWNER_ASSOCIATION` for proposed
  `POST /internal/v1/contracts/crew/operations/:operationId/resolve` and
  `LOOKUP_CREW_OWNER_ASSOCIATION` for proposed
  `GET /internal/v1/contracts/crew/operations/:operationId`. Both remain unmounted.
  Scope each to the verified full caller namespace/original operation and exact
  retained work/resource grant; no wildcard, creation, worker impersonation or
  permission inherited from membership/Crew-local action names.
- [ ] POST must echo exact existing nine-field `AssignmentWork`; path/body operation
  and UUID idempotency key agree. GET has no body/query. Independently verify
  caller scope, native session/delegation, consent, parties and all owner revisions.
  Each retry uses a fresh service assertion, the same original business identity.
- [ ] Ratify current eligibility versus historical disclosure/recovery, and the exact
  `PENDING`/`UNKNOWN`/`REJECTED` mappings. Never invent absence, terminal rejection
  or replacement work after timeout. Verified native session invalidity alone maps
  to `401 SESSION_INVALID`; service-proof/unclassified upstream 401 maps to fixed
  sanitized 503. Ratify concealed 404, binding-conflict 409 and fixed error allowlists.
- [ ] Owner writer, token issuance, durable original-operation association, receiver
  proof/replay enforcement and joint native tests must exist before attachment.
  Remote checks precede SQL locks; fresh synchronous local resource/revocation
  checks follow lock waits, precede writes/COMMIT and final disclosure.

## Member 2 provisioning decisions: pending Member 1/4 co-sign

Every row below is a **Member 2 candidate decision**, not installed grants or
accepted deployment parameters. Member 4 co-signs provisioning, key custody,
capacity/deadlines and independent control; Member 1 co-signs original actor/
delegation, error/history disclosure and browser/original-operation behavior.
Use the paired [mapping/outcome/error/registration tables](../api/member2-marketplace-shift-crew-receiver-schema-v1.md#ratification-tables-member-2-decision-pending-member-14-co-sign)
as one review packet. No approval is inferred from an unchecked prerequisite.

### Query-level role packet

| Separate identity | Candidate exact query/privilege envelope | Required restricted-LOGIN evidence |
| --- | --- | --- |
| Migration/provisioning owner | Own reviewed DDL/triggers/indexes/constraints and role grants. No application connection or inheritance/SET ROLE path from runtime/writers. Active migration promotion is a separate rollout-window decision. | Show ownership only here; revoked PUBLIC/default ACLs, no runtime membership/admin option, no credentials in host/BFF/tunnel. |
| Marketplace shift lookup | SELECT only: `marketplace_job(id,publisher_id,state,revision)`; `marketplace_shift(id,job_id)`; `marketplace_shift_current(shift_id,native_revision)`; `marketplace_shift_version(shift_id,native_revision,job_revision,owner_epoch,shift_revision_token)`. Parameterized exact shift/Job/current-version join. No private `snapshot`/Job-description export. | Exact lookup succeeds; cross-owner/current-epoch checks deny; INSERT/UPDATE/DELETE, snapshot read, unrelated schemas, DDL/TEMP/role changes and unapproved function execution fail 42501. |
| Contract read receiver | SELECT exact namespace/original-work/source/version/token/party columns in the proposed association and revision-binding tables, excluding unused `created_at`; SELECT `accepted_contract(id,assignment_id,source_offer_id,publisher_id,worker_id,payload)` for canonical snapshot comparison. `payload` is required by the current `CrewOwnerSource` equality query; keep it server-private. No broad `SELECT *` or direct browser DB access. | Real read-only LOGIN can perform the exact parameterized queries; neither table mutation nor FOR UPDATE/FOR SHARE needing UPDATE is silently granted. If the final receiver avoids payload, narrow grants only after that query change is reviewed. |
| Contract assertion replay insertion | Same receiver may INSERT only `(issuer,jti,expires_at)` in `contract_service_assertion_replay`; DB supplies `consumed_at`. Existing insertion has no RETURNING and needs no replay SELECT. If startup readiness reads replay columns, separately enumerate SELECT `(issuer,jti,expires_at,consumed_at)` for that query; no UPDATE/DELETE, TRUNCATE or sequence privilege. | Fresh jti admits once; duplicate rejects without clearing evidence; unapproved mutation/reads fail. Replay maintenance has a separate identity and cannot enable business actions. |
| Marketplace shift writer | Owner-authorized separate LOGIN: SELECT exact current owner/version/policy facts; INSERT `marketplace_shift(id,job_id)`, version's six explicit binding/snapshot columns, and current `(shift_id,native_revision)`; UPDATE only `marketplace_shift_current.native_revision` with required predicate SELECT. No UPDATE/DELETE of identities/version snapshots. No sequence grants: IDs/tokens are owner-generated. | Atomic initial version/token/current reference; exact retry; changed binding; revocation after waits/pre-COMMIT; forbidden history rewrite and stale-current advance. Trigger/FK/index/row-lock waits are part of the tested lock graph. |
| Contract association/token writer | Separate owner-authorized LOGIN: required SELECT of canonical accepted snapshot and immutable association/token evidence; INSERT explicit non-default binding columns in revision/association proposals, no UPDATE/DELETE or native accepted_contract creation. Additional append-only owner-decision receipt/journal INSERT and its exact SELECT columns need separate additive DDL review; the existing proposal has no negative-outcome journal. | Duplicate exact vs conflict, current consent/delegation, stale tokens/epochs, uncertain COMMIT and durable rejection-fence races. Do not grant receiver/Crew/BFF these writes. |

The version INSERT columns above are `shift_id,native_revision,job_revision,
owner_epoch,snapshot,shift_revision_token` (six supplied columns; `created_at`
is DB-default). Association/revision column lists are the immutable columns in
the linked proposals except `created_at`, to be copied explicitly into the future
reviewed SQL packet; not a table-wide INSERT/SELECT wildcard grant. Future owner
decision/journal physical columns are not invented as already deployed objects.
Scope schema USAGE and database CONNECT only to the owning database; remove
PUBLIC TEMP/unapproved inherited/default-ACL access in the isolated packet.
No new SECURITY DEFINER bridge, cross-service credentials or nine-role change.

### Initial disposable-test budgets and retention

These are concrete **unmeasured experiment proposals**, not production values or
currently enforced settings. Member 4 must co-sign, measure and implement them
before an experiment is authorized. Missing enforcement denies attachment.

| Allocation within one transport call | Proposed maximum | Nested enforcement |
| --- | --- | --- |
| Caller current-authority/signing + DNS/TLS + complete request receipt | 400 ms | One combined phase, not 400 ms for each activity; reject before dispatch if insufficient remainder. |
| Receiver proof/replay + remote owner/Auth/delegation preflight | 800 ms | Aggregate bound for all serial/parallel lookups; no network I/O under owner SQL locks. A downstream 3000 ms default must be reduced to remaining budget. |
| DB acquisition/lock/SQL/COMMIT/cleanup | 1000 ms | Within this phase: pool 150 + lock 150 + SQL 400 + COMMIT 200 + cleanup 100 ms. After pool acquisition, transaction work/settlement max 850 ms. Each statement is capped by the lesser of its sub-budget and actual remaining deadline, not reset to a full phase per query. |
| Response transfer, strict stream cap and validation | 300 ms | Enforce 8192 bytes, no redirect/compression/extra or duplicate fields; only original-work echo is eligible. |
| Failure response and settlement-observation reserve | 500 ms | Included, not additional business execution time. Uncertain work retains its permit and independent in-flight fence after the caller deadline. |
| **Total** | **3000 ms** | One monotonic transport deadline. No phase reset, automatic operation retry or new unreviewed wire field. |

Existing coordinator claim/history transactions are outside
`boundedAssignmentCall`; this table does not falsely claim the entire Crew
coordinator invocation is already bounded to 3000 ms. A reviewed trusted
remaining-budget handoff is required at process boundaries; assertion lifetime
30 seconds is not a substitute. Any post-deadline observation may inspect only
settlement under fresh recovery authority, not dispatch/mutate/disclose success.
Observe unsettled operations for another 2000 ms initially, then quarantine/escalate
while retaining permits/fences until definitive settlement; elapsed observation
never releases capacity or proves rollback. Budget/fresh authority exhaustion
before COMMIT requires confirmed rollback; submitted/lost-ACK COMMIT is uncertain.

| Resource / retention decision | Proposed isolated-test limit or rule | Ownership / unresolved deployment prerequisite |
| --- | --- | --- |
| Concurrency | At most two replicas, one outstanding transport call per instance; aggregate two, per verified caller namespace one, per original operation one. Reserve atomically before dispatch and retain until underlying work settles. No queue is added. | M4 enforces aggregate/per-namespace reservation independently of process memory; M2 validates business binding. Local counters alone cannot enforce the aggregate. |
| Pool headroom | Per owning database: max two receiver/lookup connections per replica (four total), separate writer one, migration owner one, operational/recovery one: seven total. Replay shares the receiver pool. | M4 measures DB/connection costs including Auth and shared workloads; no production capacity acceptance or pool-setting change follows. |
| Retained business admission | Experiment hard cap 100 original owner-operation slots; admit at most 80 new operations, leaving 20 slots of headroom for completing/reconciling already reserved identities. Reserve required identity/association/token/evidence capacity before owner work; never allocate a replacement operation from recovery headroom. | M2 writer must implement atomic reservations; M4 audits storage/WAL/index/pool headroom. Per-operation footprint must be bounded/measured before accepting the cap; insufficient byte/row capacity denies new work. |
| Replay capacity | Experiment global 2000 rows, max 1000 per caller namespace; reserve the final 20% of each for exact authorized original-operation recovery traffic. Runtime never deletes replay rows to admit a retry. | M2/M4 must implement/test accounting and distinct current recovery permission; exhausted reserved capacity returns 503 and preserves identity. Extra recovery capacity is an explicit operator decision, not bypass or auto-reset. |
| Retention | Keep all unresolved operations, tokens, snapshots, decisions and required associations without automatic expiry/deletion. Retain resolved evidence for the entire disposable experiment too; remove only during authorized whole-environment test teardown after worker quiescence/settlement and sanitized evidence capture. Session/lease/assertion expiry does not release history. | Production resolved-retention duration, privacy/account deletion, backup horizon and durable tombstone/release protocol require M1/M2/M4 acceptance and measured capacity. No production TTL or deletion job is authorized here. |
| Independent restore / revocation | Member 4 owns independently protected rollback-resistant control storage, signing/provisioning and in-flight settlement fencing; Member 2 owns authenticated Marketplace/Contract source epochs and owner-writer enforcement; Member 1 supplies original delegation/custody denial inputs. | Keep control/checkpoints outside application snapshot restoration. Fence receiver, writer and disclosure during restore; retain uncertain transaction tickets until original-scope reconciliation confirms settlement. Choose/pin actual store, operators, control schema and receiver checks in a separate reviewed implementation; no accepting provider exists by declaration. |

### Joint ratification record (all pending)

- [ ] **M1:** co-sign exact work/delegation/consent and history/error concealment
  rules in the API tables; no inference of Worker consent from Crew acceptance.
- [ ] **M4:** co-sign receiver method/path/action/namespace, signer/public-key
  lifecycle, restricted-LOGIN SQL packet, proposed numeric budgets/quotas and
  independent restore/settlement ownership; supply actual registration evidence.
- [ ] **M1 + M4:** co-sign the mapping/snapshot/revision/outcome tables as a whole;
  specifically the new owner decision/fence evidence prerequisite for negative
  results, without asserting the current association schema already provides it.
- [ ] **M2/M4 implementation evidence:** actual query/privilege tests, revocation
  at every wait/pre-COMMIT/disclosure boundary, duplicate/conflict/uncertain COMMIT,
  key retirement, capacity retention and restore/restart tests on restricted LOGINs.

Passing a docs PR records reviewed design positions only. Even after co-sign,
implementing/promoting SQL, provisioning keys/grants and attaching transport need
their own reviewed PRs and explicit environment authorization. All existing
unchecked implementation/activation prerequisites below remain in force.

## Least-privilege provisioning specification (no grants applied)

Member 2 supplies reviewed SQL per actual query/column; Member 4 verifies effective
privileges on disposable PostgreSQL before any separate rollout approval.

| Identity / responsibility | Required proposed boundary |
| --- | --- |
| Migration/provisioning owner | Separate from runtime, used only for reviewed ordered migration/promotion; no credentials in application/tunnel/frontend |
| Marketplace shift lookup runtime | Restricted non-owner LOGIN; SELECT only on exact Job/shift/current/version columns needed for the approved lookup. No cross-service DB credentials or snapshot export by default |
| Contract receiver runtime | Restricted non-owner LOGIN; SELECT only on required `accepted_contract`, `contract_crew_revision_binding` and `contract_crew_owner_association` columns, plus separately reviewed assertion-replay insertion; no association/Contract/Offer creation or mutation |
| Assertion replay | Existing `contract_service_assertion_replay` uses INSERT `(issuer,jti,expires_at)` with DB-default `consumed_at`; scope any required SELECT to actual queries/readiness. Separate retention maintenance identity; no receiver UPDATE/DELETE or replay-clearing shortcut |
| Association/token writer | Separate owner-authorized, narrowly scoped writer; immutable inserts only after current owner checks. Candidate column envelopes are specified above; final SQL and new owner-decision journal DDL still require implementation review and M1/M4 co-sign. Not the read receiver or Crew transport; no blanket GRANT ALL |

All runtime identities must lack ownership (including functions/sequences),
superuser, BYPASSRLS, CREATEDB/CREATEROLE, role-admin, DDL/schema CREATE/TEMP,
grant options, unapproved inherited/PUBLIC/default-ACL privileges and unintended
cross-service access. No SECURITY DEFINER execution bridge is proposed here.
Receiver metadata SELECT cannot become an association writer grant. SQL row locks
that require mutation privilege must trigger separate provisioning review, not
blanket UPDATE grants. Assert effective denials with SQLSTATE 42501 and verify
exactly permitted operations under the real restricted LOGIN, not the owner.
No changes to the shared nine-role defaults or Learning role bridge are implied.

## Capacity, retention and uncertainty requirements

Preserve existing [Crew transport](../../services/crew-dispatch/src/assignment-contract.ts)
bounds: maximum 3,000 ms asynchronous wait and 8,192-byte response, enforcing the
cap while streaming; no redirects, compression, unknown/duplicate fields or raw
provider errors. These are existing bounds, not new production SLOs. Receiver DB
acquisition/query/lock/cleanup budgets and total cross-service allocation must be
ratified within the caller budget; don't reset the clock at signing/headers/body.
Prove late work cannot mutate/disclose and uncertain connections are discarded.

Proposed initial disposable adapter-test budget: **one outstanding transport call
per instance**, reserve before dispatch and retain capacity until underlying work
actually settles, even after caller timeout. This is not implemented or accepted
as a deployment-wide quota. Member 2's tables above now propose exact isolated
quotas/headroom and fixed overload behavior; M1/M4 co-sign, measurement and
implementation remain pending. A permanently
unsettled call blocks that slot; restarting never proves an operation did not occur.

[Coordinator](../../services/crew-dispatch/src/assignments.ts) already commits
`attempted=true`, UNKNOWN and a 60-second lease before transport; subsequent work
uses lookup only. Keep lease/claim/revision checks and original identities intact.
No blind resend, replacement key, token rotation or assumed rollback after an
uncertain COMMIT. Association/history/token/fence retention must cover every
approved replay, historical lookup and backup/restore horizon. **No TTL/deletion
is authorized** until Members 2/4 ratify exact durations, capacity/exhaustion and
protected recovery custody. Never drop unresolved operations or immutable history
to free slots. Deployment remains blocked while that retention policy is open.

## Restore fencing and required evidence

Owner epochs copied into application rows cannot attest to their own freshness.
Provision an independently protected rollback-resistant current-control source,
with separate ownership/credentials and approved update/revocation/recovery rules.
Authenticate exact source/owner/revision/token/snapshot/epoch and operation before
dispatch and disclosure. Missing, stale, revoked or mismatched control denies;
application restore/restart never creates a replacement grant or accepts old epochs.
Post-restore reconciliation uses only original durable identities. Historical
disclosure requires separate explicit authority, not renewed dispatch eligibility.

- [ ] Member 2 provides approved source/writer/receiver contracts; Members 1/4 sign
  scoped ownership, payload and resource/recovery semantics.
- [ ] Verify unchanged active migration plans; review promotion/locking/rollout of
  proposal SQL separately and audit least-privilege queries/ACLs on disposable DBs.
- [ ] Native tests cover wrong caller/account/shift/parties/tokens, stale versions,
  concealed errors, replay/changed binding and post-lock/pre-COMMIT revocation.
- [ ] Withheld signing/network/SQL/commit tests prove deadlines, retained permits,
  no duplicate submission, late-outcome isolation and original-operation recovery.
- [ ] Backup/restore/restart tests prove missing/stale/revoked/mismatched independent
  control and withheld-callback revocation deny with no unauthorized writes/disclosure.
- [ ] Review pool/global capacity, retention/fence horizons, key rotation, monitoring,
  incident recovery and sanitized evidence; obtain explicit environment activation
  authorization only after implementation/provisioning/required approvals and E2E.

[`crew-revision-token.ts`](../../services/contract/src/crew-revision-token.ts)
checks canonical `gzs1`/`gza1`/`gzc1` syntax only. Possession/equality, 32-byte
randomness, a valid prefix or successful decode establishes no issuer, owner,
eligibility, consent, revocation lease or restore authority. The retained
authenticated owner binding and independent current checks are mandatory.

Active migrations and grants remain unchanged; proposal SQL stays inactive.
Default-denying `CrewOwnerSource` and throwing `AssignmentTransport.submit/lookup`
remain unchanged. `DOMAIN_ATTACHMENT_READY=False`, `CHAT_REDACTION_RELAY_ENABLED=false`,
`005_read_locks.sql`, Admin locks and all production defaults remain untouched.
Phase 4 E2E alone cannot unlock a gate. No code, configs, credentials or migrations
are added or changed by this documentation-only review.
