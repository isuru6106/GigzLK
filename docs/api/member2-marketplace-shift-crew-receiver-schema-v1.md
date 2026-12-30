# Marketplace shift and Contract Crew receiver: schema/design candidate v1

Baseline: `origin/main 031b701` (merged #400). **DRAFT_FOR_JOINT_REVIEW**, not a
mounted API, deployed migration, caller registration or activation approval.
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
eligibility/disclosure checks. `PENDING`/`UNKNOWN`/`REJECTED` negative-result and
historical-recovery translations remain OPEN; no unverified terminal result is
selected. Response cap is the existing Crew 8192-byte exact JSON/work-echo boundary;
no raw parties, terms, snapshots or credentials beyond the existing work are added.
Proposed receiver codes are fixed 400 INVALID_REQUEST, verified user 401
SESSION_INVALID, resource 403 FORBIDDEN, concealed 404 NOT_FOUND, stale/changed
409 CONFLICT and unavailable 503 DOMAIN_UNAVAILABLE. Native service-proof
401 SERVICE_AUTH_INVALID/403 SERVICE_ACCESS_DENIED map to adapter 503, never a false
user invalidity claim. Contract/user authorities must remain independently checked.
All proposed responses are no-store; no raw DB/provider details are forwarded.

## Remaining work and verification boundary

### Member 1 receiving-contract review / original-operation ownership

Member 1 records **design-level non-objection** to the proposed exact POST/GET
receiver shapes and receiver-specific action separation above. This is not joint
ratification: Members 2 and 4 must explicitly approve the exact receiving schema,
durable writer/operation association, resource/delegation and historical-result
semantics. In particular, negative-result translations remain OPEN. No receiving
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

Verification: 40 Contract tests (including canonical token validation and five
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
