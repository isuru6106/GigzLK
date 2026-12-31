# Marketplace shift and Contract Crew receiver: schema/design candidate v1

Baseline: `origin/main 56a3e7a` (through #416/#417).
**MEMBER_2_DESIGN_DECISIONS; MEMBER_1_MEMBER_4_JOINT_RATIFICATION_PENDING**.
Not a mounted API, deployed migration, caller registration or activation approval.
This increment follows the scoped design agreement for Marketplace shift ownership
and `gzs1`/`gza1`/`gzc1` token domains. Exact schema/receiver/writer/provisioning
details below remain proposals for review; the earlier [decision ledger](member2-member4-crew-job-contract-mapping-v1.md)
must not be read as deployment evidence.

## Inactive SQL proposals

- [Marketplace proposal](../../services/marketplace/schema-proposals/008_marketplace_shift.sql):
  `marketplace_shift(id, job_id, created_at)` has a local restrictive Job FK.
  Immutable `marketplace_shift_version` rows bind `(shift_id, native_revision)`
  to a captured `job_revision`, `owner_epoch`, owner-private snapshot and unique
  shift token. `marketplace_shift_current` references an existing version and can
  advance only; identities/versions cannot update/delete. Old versions remain.
- [Contract proposal](../../services/contract/schema-proposals/005_crew_owner_association.sql):
  `contract_crew_revision_binding` binds both unique Contract-issued tokens,
  numeric native versions and owner epoch to the exact local native Contract,
  assignment, accepted Offer and parties using a composite FK. Current native
  immutable versions are both 1; evolution needs a separate reviewed schema change.
  `contract_crew_owner_association` retains the original caller namespace/work,
  shift token/native version/epoch, Job/Application/Offer IDs and versions, exact
  Contract token pair/native versions/epoch and actual native IDs/parties.
  A local FK binds that exact tuple, and an invoker trigger compares copied
  Job/Application/Offer facts against the retained canonical accepted snapshot.
- Association key is `(caller_issuer, caller_subject, caller_audience, caller_scope,
  operation_id)`. Unique scoped invitation and unique assignment constraints
  preserve one original association; UPDATE/DELETE are denied. A changed binding
  conflicts rather than replacing history. Constraint conflicts are not an
  implementation of automatic HTTP retry recovery: the future writer must compare
  **all** immutable fields on a duplicate key and disclose only with current authority.

Both files reside in `schema-proposals/`, outside the explicit migration plans.
Normal migrate/startup/readiness/role packets are unchanged. No runtime GRANT,
SECURITY DEFINER, source writer, token issuer or new control row is installed.
Promotion needs migration review and a rollout window: ordinary unique indexes,
FKs and triggers acquire table locks. No destructive backfill or legacy mapping
adoption is authorized. Tests apply proposals only to owned disposable schemas.

Marketplace and Contract remain separate persistence owners. No cross-database
FK is invented for shift/Job/Application references in Contract. The future
Member 2 owner-authorized writer must independently verify those references and
the exact current owner snapshot before committing. SQL structure, a copied epoch
or caller knowledge is not ownership/consent/delegation authority. The shift
snapshot's business fields/lifecycle and requester-to-Publisher authorization
remain separately reviewed; arbitrary JSON accepted structurally by the proposal
cannot authorize a real writer. Operations `work_schedule` is untouched and
never becomes a shift through identity equality or implicit conversion.

## Equality token domains and provenance

| Owner/domain | Exact wire format | Immutable binding |
| --- | --- | --- |
| Marketplace shift | `gzs1.` + 43 base64url characters | Shift, Job, captured Job version, native shift version, exact owner snapshot, owner epoch |
| Contract assignment | `gza1.` + 43 base64url characters | Actual assignment/Contract/Offer/parties, native assignment version, accepted snapshot, owner epoch |
| Contract accepted version | `gzc1.` + 43 base64url characters | Same actual Contract/assignment/Offer/parties, accepted native version/snapshot, owner epoch |

The issuing owner must generate 32 cryptographically random bytes, encode canonical
unpadded base64url, and persist the binding atomically. No DB default generates a
token in this proposal. All tokens are 48 characters; final encoded characters
have canonical unused bits. [Syntax validator](../../services/contract/src/crew-revision-token.ts)
checks domain, alphabet, length and decode/re-encode equality only. SQL checks
the same format and uniqueness. It does not verify issuer, current authority,
freshness or restore safety. Tokens are not credentials, signatures, permissions,
hash-derived authority or `String(1)` aliases; compare exact bytes, never order them.
An identical owner-version retry reuses its retained token. Lost acknowledgements
cannot authorize token rotation or replacement of the original operation.

Owner lookup must validate the exact retained token/native-version/snapshot/epoch
binding. Independent protected restore authority must deny pre-restore references
until fencing/reconciliation completes; restored application epochs cannot approve
themselves. Token retention/release, exhaustion, restore rollout and production
budgets remain prerequisites; no expiry/deletion/reissue shortcut is selected.

## Proposed Marketplace current-version lookup (UNMOUNTED)

`GET /internal/v1/marketplace/shifts/:shiftId`, no query/body. Proposed permission
`READ_SHIFT_CURRENT`, scoped to the exact shift and its persisted Job. Caller
registration is separate from Auth/Contract audiences; service proof alone is
insufficient. Require current user/delegation and Publisher ownership or a
separately approved exact service/resource grant. No Worker/profile-fact grant
or browser role/header can authorize lookup.

Proposed successful JSON is exactly:

```ts
{ shiftId: UUID; jobId: UUID; jobRevision: number; nativeRevision: number;
  shiftRevision: string /* gzs1 */; ownerEpoch: UUID }
```

IDs are canonical UUIDs; revisions are 1..2147483647. The row comes from the
identity/current/version join, not a caller-supplied snapshot. No private snapshot,
credentials or schedule fields are returned. Recheck registered authority, native
session and original resource disclosure before returning. If the captured Job
version or expected original shift version differs, return concealed fixed 409;
do not silently advance/rebind the original operation. Missing/undisclosable
shift is concealed 404; unavailable/unverified owner state is 503, not absence.
Metadata lookup is not dispatch eligibility, funding or operational readiness.
Lifecycle/timing/consent rules need separate acceptance before any accepting host.

## Exact proposed Contract receiver permissions (UNMOUNTED)

Initial local candidate registration: issuer **and** subject
`urn:gigzlk:local:service:crew-dispatch`; receiver audience
`urn:gigzlk:local:contract`. Register Contract public keys/grants independently.
Auth audience `urn:gigzlk:local:auth` and session-check registration are separate
prerequisites; this PR adds no Auth branch/key/config/grant. No wildcard environment
or production identity is authorized by this local design.

| Proposed Contract action | Exact method/path | Exact resource and allowed effect |
| --- | --- | --- |
| `RESOLVE_CREW_OWNER_ASSOCIATION` | `POST /internal/v1/contracts/crew/operations/:operationId/resolve` | Full verified caller namespace + original operation/work. Resolve an **already provisioned immutable association**; no association/Offer/Contract creation or worker impersonation |
| `LOOKUP_CREW_OWNER_ASSOCIATION` | `GET /internal/v1/contracts/crew/operations/:operationId` | Same original caller namespace + operation and retained work/resource grant. Lookup/disclosure only; missing lookup never authorizes resolve/replacement |

POST body is exactly the existing nine `AssignmentWork` fields; path operation ID,
body operation ID and UUID `Idempotency-Key` must match. Caller scope must equal
the independently authenticated registration/delegation namespace. Issuer,
subject and audience come from verified proof, not JSON or browser headers.
GET permits no body/query; the receiver resolves the original work under that
same namespace and independently rechecks its exact participant/resource grant.
Both routes reject aliases, duplicate/unknown fields, malformed UTF-8 and changed
bindings. Fresh service assertions use the existing RS256 token type, registered
RSA public keys/kid, fresh lowercase 32-hex jti, 30-second lifetime and durable
one-time replay. Each retry uses a fresh assertion and the **same** business identity.

These are receiver-specific action names, not aliases of Crew-local PREPARE/
DISPATCH/LOOKUP/RECORD actions. They grant no table writes, membership, accepted-
offer handoff, `RECORD_ACCEPTANCE`, Operations lookup, refresh or Auth mutation.
The current Contract `HttpAction`/consumer allowlists remain unchanged and deny
these names. A later reviewed receiver/registration PR must implement exact proof,
delegation/current session, resource/disclosure, freshness/restore and replay checks.
Remote owner verification occurs outside SQL locks; local authority must be
rechecked after waits and immediately before any writer COMMIT/disclosure.

Candidate positive projection reuses existing `AssignmentOutcome` only after
current authorized owner/token evidence validates the whole original association:

```ts
{ work: AssignmentWork; status: "CONFIRMED"; confirmation: {
  assignmentId: UUID; contractId: UUID;
  assignmentRevision: string /* gza1 */; acceptedContractRevision: string /* gzc1 */
} }
```

This is not emitted by `CrewOwnerSource` today, which returns native integers only.
Association presence alone cannot emit CONFIRMED without the separately approved
eligibility/disclosure checks. The decision tables below specify Member 2's
candidate negative-result/historical rules, pending Member 1/4 co-sign; they do
not implement those outcomes. Response cap is the existing Crew 8192-byte exact JSON/work-echo boundary;
no raw parties, terms, snapshots or credentials beyond the existing work are added.
Proposed receiver codes are fixed 400 INVALID_REQUEST, verified user 401
SESSION_INVALID, resource 403 FORBIDDEN, concealed 404 NOT_FOUND, stale/changed
409 CONFLICT and unavailable 503 DOMAIN_UNAVAILABLE. Native service-proof
401 SERVICE_AUTH_INVALID/403 SERVICE_ACCESS_DENIED map to adapter 503, never a false
user invalidity claim. Contract/user authorities must remain independently checked.
All proposed responses are no-store; no raw DB/provider details are forwarded.

## Ratification tables: Member 2 decision, pending Member 1/4 co-sign

Every row in this section is **[PENDING JOINT RATIFICATION M1/M4]**. This closes
Member 2's proposed choices for review, not the implementation or team approval.
The [provisioning tables](../deployment/member4-crew-receiver-provisioning-fencing-v1.md#member-2-provisioning-decisions-pending-member-14-co-sign)
are the paired operational requirements. No row authorizes active SQL promotion.

### Owner mapping and consent

| Link / decision | Authoritative source and verifier | Sole writer / immutable evidence |
| --- | --- | --- |
| Shift -> Job/version | Marketplace verifies `marketplace_shift.job_id` against the actual Job FK, Publisher and exact captured Job/native-shift revision/current pointer. Operations schedule IDs never stand in for shifts. | Member 2's Marketplace owner-authorized writer creates shift identity and immutable versions plus current pointer in one owner transaction. Neither Crew nor BFF writes them. |
| Minimum shift snapshot | Proposed exact owner-private allowlist: `{schemaVersion:"GIGZLK_CREW_SHIFT_OWNER_V1",shiftId,jobId,jobRevision,publisherAccountId,nativeRevision,ownerEpoch}`. UUIDs canonical; positive native revisions; owner rows, not supplied JSON, determine every value. Token is stored alongside the snapshot, not recursively inside it. | Marketplace issues only this reviewed identity/version snapshot initially. No independent attendance, schedule, shift-time or capacity model is invented. Any extra business fields require separately reviewed schema-version evolution. This allowlist is proposed, not currently enforced by the SQL JSON-object check. |
| Job -> Application -> accepted Offer | Marketplace verifies the persisted Application belongs to that Job, accepted Offer binds that Application/Job/Publisher/Worker, and its retained `marketplace_contract_handoff.payload` is the accepted owner snapshot. Contract validates that source with `acceptedOfferSnapshot`. | Existing native worker-authorized acceptance remains the only acceptance flow. Crew invitation acceptance, BFF selectors or an operator-written association never manufacture Offer consent or call `RECORD_ACCEPTANCE`. |
| Accepted Offer -> actual Contract/assignment | Contract resolves local `accepted_contract.source_offer_id`, actual IDs/parties and retained accepted payload; the proposal composite FK/trigger binds the exact tuple. Compare historical captured revisions to the accepted payload, not a later live Application revision. | Existing native Contract creation owns Contract/assignment IDs. A separate Member 2 owner-authorized association writer reads those records and writes revision binding plus original-operation association atomically in Contract DB; it creates no Offer or Contract. No cross-DB FK or distributed atomic commit is claimed. |
| Original operation | Verify full `(issuer,subject,receiver audience,callerScope,operationId)` plus all nine original work fields, shift/Job/Application/Offer snapshots, actual parties, native versions, tokens/epochs and source/delegation-policy evidence. | Owner writer retains exact immutable association. Identical duplicate returns the original only under current disclosure authority; any changed field conflicts 409, never upsert/rebind. Cross-owner verification occurs before SQL locks; independent local current/fence checks repeat after waits and before COMMIT. |
| Requester/delegation/role | Requester must be the actual Publisher or an independently registered exact Publisher delegate for this operation/shift/Job/worker/role. Crew owns staffing-request/invitation/role facts; the owner policy validates those facts and exact participant/scope, not role UUID equality alone. | Marketplace/Contract owner-policy authority (Member 2) authorizes writer scope; Member 1 retains original authenticated actor/delegation; Member 4 attests Crew-owned facts. Missing/unreviewed delegation or role policy denies; no browser role/profile fact or service proof alone suffices. |
| Fresh eligibility vs history | New association eligibility requires current owner authorization, exact current shift/Job version, Job OPEN and independently verified accepted Worker consent/parties. Any canceled/replaced source or stale binding denies new work. | Historical lookup may disclose the original accepted facts under a separate current recovery/disclosure grant even if the Job later closes or the original session expires. It never creates new eligibility, transfers consent or treats CONTRACT_ACCEPTED as funding/readiness. |

Network preflight plus a local recheck does not make remote owner revocation
atomic with Contract COMMIT. Member 2 selects an owner-supported version/authority
fence effective through settlement for new owner writes, pending M1/M4 co-sign
and a reviewed concrete protocol; a preflight snapshot alone is insufficient.
Read disclosure uses its final point-in-time check, not a lease after response.
Neither a copied owner epoch nor this document provides a fence; missing or
unreviewed coordination keeps writes denied.

### Revision issuance and replay identity

| Reference | Member 2 decision for the future owner implementation |
| --- | --- |
| `gzs1.<43>` | Marketplace generates 32 random bytes and atomically retains canonical token + exact shift/Job/native-version/snapshot/owner-epoch binding. |
| `gza1.<43>` / `gzc1.<43>` | Contract independently generates and atomically retains each 32-byte token against actual assignment/Contract/Offer/parties, accepted snapshot, native versions and owner epoch. Current native versions are separately represented as integer 1; they are never token encodings. |
| Duplicate / collision | Exact owner-version retry reuses retained tokens. Enforce unique domains/bindings; a collision rolls back or regenerates before commit. Never rotate on missing lookup, timeout, restart or lost acknowledgement. The writer must serialize concurrent issuance and recover by original identity. |
| Current vs historical | Exact equality only, no ordering or numeric conversion. New work verifies current owner pointers/epochs; history verifies original retained references plus separately current disclosure/restore authority. A later revision cannot silently repair the original operation. |

### Authoritative outcomes and historical disclosure

Successful outcome JSON remains exactly the existing `AssignmentOutcome` union
with exact original work echo; evidence below is server-private, not extra wire
fields. **The existing association proposal can represent a completed mapping,
not pending/rejection decisions.** The future writer needs separately reviewed
owner operation/decision evidence: original namespace/work, monotonic decision
version, verified policy/source references, terminal/nonterminal state and a
durable no-late-completion fence for rejection. No such journal exists today;
its additive DDL, owner-only writes and recovery queries require a follow-up PR.
The read-only receiver must never fabricate or write that evidence.

| Outcome | Required authoritative evidence | Recovery / terminal meaning |
| --- | --- | --- |
| `CONFIRMED` | Committed exact owner association, actual Contract/assignment, retained token/snapshot/epoch binding, completed owner decision and current disclosure grant. | Terminal historical confirmation only; later eligibility withdrawal cannot rewrite history. No funding or permission to act is inferred. |
| `PENDING` | Exact owner-written operation receipt with a committed nonterminal processing decision, no terminal decision, and currently authorized original-scope disclosure. A local Crew lease/row is insufficient. | Owner has positively acknowledged unresolved processing. Preserve identity; lookup/reconcile only, never dispatch/replace again. |
| `UNKNOWN` | Current authorized historical lookup of the exact retained original owner operation succeeds but cannot establish its final outcome (including owner-recorded commit uncertainty). | Nonterminal uncertainty. A timeout, missing row or denied/unavailable lookup does not itself justify a successful UNKNOWN wire response; the coordinator retains UNKNOWN locally on transport failure. |
| `REJECTED` | Owner-written, committed terminal rejection bound to exact original work/policy, with a durable fence proving no late association/confirmation can occur. Independently resolve any potentially committed competing writer first. | Terminal for this operation only. Not inferred from cancellation, stale eligibility, missing rows, 403/404/503 or an expired lease. It is not an automatic authorization for replacement work. |
| Historical disclosure denied/unavailable | No currently valid historical grant, expired/revoked disclosure authority, unresolved independent fence or unavailable owner evidence. | Return concealed/sanitized HTTP failure below; preserve original identity and uncertainty. Historical permission is not dispatch permission and may be independently revoked. |

Terminal decisions cannot flip between CONFIRMED and REJECTED. Later cancellation
or eligibility changes are separate facts, not history replacement. Recovery
grants must capture independently revocable worker/grant ID/version, original
namespace/resource/operation, exact disclosure purpose and deadline; they cannot
depend on deleted user credentials or possession of an operation ID alone.

### Exact error / concealment matrix

Evaluate coarse service/action admission before resource resolution; test resource
existence and resource disclosure together so a guessed foreign ID is concealed.
The receiver's native service-proof boundary and Crew adapter mapping are separate.

| Condition | Native receiver status/code | Crew adapter / recovery |
| --- | --- | --- |
| Invalid schema, unknown/duplicate keys, malformed UTF-8, invalid path/body/key agreement | `400 INVALID_REQUEST` | Local Crew input validation remains 400; an unexpected receiving rejection of server-constructed work is sanitized `503 ASSIGNMENT_UNAVAILABLE`. No provider details or replacement permission. |
| Invalid inbound service proof / no service action permission | `401 SERVICE_AUTH_INVALID` / `403 SERVICE_ACCESS_DENIED` | Sanitized `503 ASSIGNMENT_UNAVAILABLE`; never user SESSION_INVALID. |
| Authoritatively invalid delegated native user session | `401 SESSION_INVALID` | Only this proof may become user 401. An independently authorized historical worker need not present deleted/expired user credentials. |
| Verified caller lacks coarse action/account/delegation permission, independent of whether the resource exists | `403 FORBIDDEN` | Fixed denial; no outcome or existence disclosure. |
| Missing original operation/shift, foreign namespace/participant/resource, or undisclosable existing resource | `404 NOT_FOUND` | Same body for missing and foreign; no terminal rejection or inferred absence. |
| Changed original binding or stale expected version, AFTER independently authorizing disclosure of that original scope | `409 CONFLICT` | Preserve original binding; never reveal a conflict to an otherwise concealed caller. |
| Unverified owner/control state, source failure, timeout, exhausted capacity or uncertain settlement | `503 DOMAIN_UNAVAILABLE` | Sanitized `503 ASSIGNMENT_UNAVAILABLE`; retain original identity/recovery state, no empty success. |

All failure bodies contain fixed codes only; no raw ownership, snapshots, keys,
tokens, SQL or upstream diagnostics. Historic outcomes cannot bypass current
disclosure. A new grant/version never substitutes for the originally captured
grant while work is in flight; retries need fresh, independently approved authority.

### Registration and public-key custody

| Boundary | Member 2 candidate registration / exact permissions | Ownership and co-sign |
| --- | --- | --- |
| Crew identity | Issuer = subject `urn:gigzlk:local:service:crew-dispatch`; local review scope only. | Member 4 owns Crew signing/private-key custody. Members 2/4 approve actual public PEM fingerprints and `kid` inventory privately; no material is provisioned by this doc. |
| Auth receiver | Audience `urn:gigzlk:local:auth`; exact POST `/internal/v1/auth/session/check` only, delegated token audience `marketplace`. | Member 2 owns Auth registration. Existing Operations/Learning/Marketplace grants are not reusable. Crew Auth registration remains unimplemented/unprovisioned until separately reviewed. |
| Contract resolve | Audience `urn:gigzlk:local:contract`; only `RESOLVE_CREW_OWNER_ASSOCIATION`, POST `/internal/v1/contracts/crew/operations/:operationId/resolve`, exact nine-field body and matching path/body/Idempotency-Key. | Member 2 owns Contract receiver/action/resource registration; Member 1 co-signs original delegation/work, Member 4 the exact calling transport. Resolve reads only an already owner-written association. |
| Contract lookup | Same Contract audience; only `LOOKUP_CREW_OWNER_ASSOCIATION`, GET `/internal/v1/contracts/crew/operations/:operationId`, no query/body. | Exact verified namespace/operation/retained-resource grant; historical disclosure requires its own current grant purpose/version. No enumeration, writer permission or inheritance from Crew-local actions. |
| Rotation / revocation | Pin issuer/subject/receiving audience, registered `kid`, current registration/grant version, RSA >=2048 and existing 30-second RS256 service-proof type/fresh 32-hex jti with durable replay. Auth/Contract inventories are approved independently; reuse of a public key never shares permission. | Member 4 provisions candidate public keys before switching signers; Member 2 verifies every receiving replica/current registration, then Member 4 retires old signing use and Member 2 removes/revokes old receiving entries. Emergency revocation denies immediately when observed; no promise of file hot-reload or atomic cluster-wide revocation. Quiesce/replace snapshot-configured replicas and verify retirement before claiming completion. Actual `kid`s, fingerprints, overlap and provisioning records remain M1/M4 joint review inputs, not invented defaults. |

Proposed normal rotation ordering: publish the candidate public key and record
all receiver-replica acknowledgements before first signing with it; stop signing
with the old key, retain verification until its last issued assertion's registered
timing window expires and admitted in-flight work settles, then remove and verify
denial on every receiver. Missing last-signature/quiescence evidence blocks
retirement. Emergency revocation stops admission/dispatch first and reconciles
original uncertain operations; it does not wait out normal overlap or clear replay.

## Remaining work and verification boundary

### Member 1 receiving-contract review / original-operation ownership

Member 1 records **design-level non-objection** to the proposed exact POST/GET
receiver shapes and receiver-specific action separation above. This is not joint
ratification: Member 2's candidate decisions above still require Members 1 and 4 to co-sign the exact receiving schema,
durable writer/operation association, resource/delegation and historical-result
semantics. Negative-result rules above are candidate decisions, not installed owner evidence. No receiving
grant, caller registration or accepting transport is approved by this review.

BFF accepts only the existing browser request/invitation selectors and retains
the server-verified caller/account and original operation. It does not write
shift/Job/Offer associations, issue owner revision tokens, impersonate a Worker,
or convert invitation acceptance into accepted Offer consent. Crew retains its
original nine-field work; Contract owns its immutable receiving association.
Retries use fresh service assertions with the same original business operation
and exact delegation scope; missing/uncertain lookup never authorizes replacement
or a second dispatch. Fresh eligibility and historical disclosure are separate.

Learning invocation/delegation receipts are a separate BFF-owned namespace and
confer no Crew/Contract authority. Marketplace listing closure and Auth admission
cancellation likewise cannot confirm Crew assignment. Browser callers cannot
choose issuer, subject, audiences, account/session, owner revisions or grants.
Only trusted native user-session invalidity becomes `401 SESSION_INVALID`;
service-proof and unclassified upstream 401 failures stay sanitized unavailable.
Default-denying `CrewOwnerSource`, `AssignmentTransport.submit/lookup`, all
protected flags and activation requirements remain unchanged.

This PR defines candidate DDL/validation/design only. The actual internal owner
writer, association ingestion/orchestration, snapshot business schema, lifecycle,
requester/delegation/consent policy, historical recovery, capacity/retention,
independent restore provisioning, rollout/privileges and joint E2E remain unimplemented
or unapproved. Caller grants and these exact receiving routes require joint review.
Promotion of SQL must include post-lock/pre-COMMIT revocation, duplicate vs changed
binding, uncertain commit and restricted-role tests; syntax/constraint tests cannot
replace them. Marketplace `gzs1` issuance and Contract token registration are not
automatically available after this schema/design PR.

`CrewOwnerSource` defaults, Crew `AssignmentTransport.submit/lookup`, Admin/MFA,
production User binding, Auth grants, `DOMAIN_ATTACHMENT_READY=False`,
`CHAT_REDACTION_RELAY_ENABLED=false`, migration loaders and Learning
`005_read_locks.sql` stay untouched. No transport attachment, deployment or activation.

Historical #403 evidence (not rerun for this docs-only update): 40 Contract tests (including canonical token validation and five
real PostgreSQL proposal-constraint groups) and nine runtime/default-deny tests
passed. Marketplace and Contract build/typecheck/lint, changed CJS syntax,
documentation targets and whitespace passed. SQL was applied only to unique
owned test schemas and removed afterward; proposal exclusion from native
migration plans was verified. The disposable container was ownership-checked and
removed. These results establish neither deployed privileges nor current owner
issuance/receiver behavior. An initial fixture setup encountered PostgreSQL's
temporary initialization server and a disabled native event-custody budget;
TCP readiness and an explicit disposable fixture budget corrected setup without
changing normal defaults or weakening native controls.
