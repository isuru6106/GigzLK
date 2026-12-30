# Member 4 review: Crew receiver provisioning and fencing v1

Status: **REVIEW REQUIREMENTS — NO PROVISIONING OR ACTIVATION APPROVAL**.
Baseline: `main 714850bd7a0f652969584dcdc5e5344ec3639f51` (after #404).
Review of [Member 2 receiver/schema proposal](../api/member2-marketplace-shift-crew-receiver-schema-v1.md),
especially lines 128–135 (scope isolation) and 162–170 (unimplemented prerequisites).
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

## Least-privilege provisioning specification (no grants applied)

Member 2 supplies reviewed SQL per actual query/column; Member 4 verifies effective
privileges on disposable PostgreSQL before any separate rollout approval.

| Identity / responsibility | Required proposed boundary |
| --- | --- |
| Migration/provisioning owner | Separate from runtime, used only for reviewed ordered migration/promotion; no credentials in application/tunnel/frontend |
| Marketplace shift lookup runtime | Restricted non-owner LOGIN; SELECT only on exact Job/shift/current/version columns needed for the approved lookup. No cross-service DB credentials or snapshot export by default |
| Contract receiver runtime | Restricted non-owner LOGIN; SELECT only on required `accepted_contract`, `contract_crew_revision_binding` and `contract_crew_owner_association` columns, plus separately reviewed assertion-replay insertion; no association/Contract/Offer creation or mutation |
| Assertion replay | Existing `contract_service_assertion_replay` uses INSERT `(issuer,jti,expires_at)` with DB-default `consumed_at`; scope any required SELECT to actual queries/readiness. Separate retention maintenance identity; no receiver UPDATE/DELETE or replay-clearing shortcut |
| Association/token writer | Separate owner-authorized, narrowly scoped writer; approved immutable inserts only after current owner checks. Exact SQL/columns remain `[OPEN]`; not the read receiver or Crew transport. No blanket GRANT ALL |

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
as a deployment-wide quota. `[OPEN]` Members 2/4 must agree global/per-caller quotas,
pool headroom, overload codes and bounded retained recovery capacity. A permanently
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
