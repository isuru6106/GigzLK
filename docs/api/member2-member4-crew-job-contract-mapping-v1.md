# Crew shift-to-Job/Contract and revision mapping v1

Status: **PROPOSED_FOR_JOINT_REVIEW**, with the scoped agreements recorded below.
This **doc-only update records scoped agreements and proposals for joint review**;
it does **NOT** approve provisioning, accepting transport, runtime activation or
production deployment. Original baseline: `origin/main`
`18005b67e526f1dd47003411f53ebabee1cf1bdf` (after #391).
This document supplements, rather than replaces, the existing
[Crew handoff candidate](member2-crew-assignment-handoff-v1.md).
`[OPEN]` means an unresolved prerequisite; consumers must deny, not guess.

## Current joint-review decision record

Documentation reconciliation baseline: `origin/main 031b701` (after #400).
Individual positions are also recorded in the
[Phase 2 ratification ledger](../deployment/phase2-ratification-ledger-v1.md).
The statuses below distinguish design agreement from proposals and implemented
behavior. They supersede the earlier all-open review snapshot; no new table,
endpoint, token issuer, registration or accepting provider is implemented here.

### Decision 1 — Shift Owner `[MEMBER 2 DESIGN APPROVED; MEMBER 1 NO BFF OBJECTION / UNIMPLEMENTED]`

Member 1's position: neither the BFF nor Operations `work_schedule` supplies shift
authority. Member 2 approves **Marketplace** as authoritative owner at design level,
with a new `marketplace_shift` table linked to its Job and lookup
`GET /internal/v1/marketplace/shifts/:shiftId`; Member 1 records no BFF objection.
**Both table and endpoint remain new and unimplemented**, not existing contracts
or approval to provision/activate them. Detailed implementation review remains open.
Operations retains schedule execution ownership. There is no implicit
`schedule → shift` conversion or authority derived from matching identifiers.
Shift timing, eligibility, version validation and owner-authorized lifecycle
details remain subject to review.

### Decision 2 — Durable shift → Job/Offer Association `[APPROVED — DESIGN DIRECTION]`

Members 1 and 2 agree on a dedicated, immutable association written by a
**Member 2 owner-authorized flow**, not by the browser, BFF or Crew. It must
preserve original operation identity and exact owner revisions, conflict on
changed bindings, and use local foreign keys where possible. This is approval
of the design direction only: association schema, creation authority, consent
selection and lifecycle rules still require review and implementation.
`CrewOwnerSource` remains a read-only validator; it neither writes this association
nor supplies the missing authority.

### Decision 3 — Revision-Token Provenance `[MEMBER 2 FORMAT APPROVED; MEMBER 1 PRINCIPLE APPROVED / NO BFF OBJECTION]`

Member 1 approves the principle: opaque equality references are **not credentials
or permissions**. `v1.<owner>.<opaque-id-or-sig>` was illustrative only, not an
approved encoding. Member 2 approves independently generated **32-byte random
values**, encoded as canonical, unpadded base64url, with these exact prefixes:

| Reference | Member 2 design-approved format | Member 2 design-approved issuer |
| --- | --- | --- |
| Shift revision | `gzs1.<43 characters>` | Marketplace |
| Assignment revision | `gza1.<43 characters>` | Contract |
| Accepted Contract revision | `gzc1.<43 characters>` | Contract |

The suffix is the canonical base64url encoding of the 32 bytes; the prefix is
separate. Member 1 records no BFF objection to this exact format; this does not
broaden Member 1's principle approval into provisioning or runtime approval.
Formats/issuers are **Member 2 design-approved, unimplemented**; complete joint
implementation/provisioning acceptance is not recorded. Immutable
record/snapshot/native-version binding must be persisted and validated through
authenticated, authorized owner lookup.
Possession, equality, randomness or encoding alone grants nothing. Current
eligibility, historical disclosure and independent freshness/restore fencing
require separate checks; token persistence, supersession/rotation and recovery
rules remain review prerequisites. Do not convert numeric native versions into
these tokens or fabricate them in Crew/BFF.

### Decision 4 — Crew Caller Registration & Error Boundary `[401/503 APPROVED; REGISTRATION PROPOSED]`

Approved boundary: **verified native user-session invalidity → `401 SESSION_INVALID`**;
service-proof failures and unclassified upstream `401`s → **sanitized `503`**.
This records agreement on behavior, not completion of Crew's existing error
projection gap or permission to trust arbitrary upstream errors.

Member 2 proposes this local-review identity, not a live registration:

- Issuer: `urn:gigzlk:local:service:crew-dispatch`.
- Subject: `urn:gigzlk:local:service:crew-dispatch`.
- Separate Auth and Contract audiences; exact audience registration remains for
  receiver-specific review.

Auth registration grants **session-check only** and does not register Contract
authority. Each receiver must independently validate audience, keys and permitted
actions. Crew-local assignment action names do not implicitly become Contract
permissions; existing membership permissions cannot authorize dispatch.
Contract receiver-specific method/path/resource definitions remain `[OPEN]` pending
the receiving schema and durable operation association, as do key
provisioning, caller registration, recovery authority and activation approval.

No scoped agreement above authorizes accepting `AssignmentTransport.submit/lookup`,
changes default-denying `CrewOwnerSource`, or substitutes for Member 1/2/4 joint
implementation/provisioning/negative-test and activation sign-off.

## Implemented sources and denied attachment

- [Crew staffing](../../services/crew-dispatch/src/staffing.ts): `StaffingCommand`,
  `CrewStaffing`, `CrewAuthority` and persisted reservations.
- [Wire schema](../../services/crew-dispatch/src/assignment-contract.ts):
  `assignmentWorkSchema`, `assignmentConfirmationSchema`, `assignmentOutcomeSchema`,
  `exactAssignmentJson`, `parseAssignmentOutcome`, `boundedAssignmentCall`.
- [Coordinator](../../services/crew-dispatch/src/assignments.ts): `CrewAssignments`
  and default-denying `AssignmentTransport.submit` / `lookup`.
- [Crew routes](../../services/crew-dispatch/src/http.controller.ts),
  [module](../../services/crew-dispatch/src/crew.module.ts),
  [startup](../../services/crew-dispatch/src/main.ts) and
  [read composition](../../services/crew-dispatch/src/reviewed-composition.ts).
  Startup supplies no accepting composition. Even the optional read composition
  does not attach assignment authority/transport: the module constructs
  `new CrewAssignments(pool)` with denying defaults. Selecting a runtime profile
  is not permission. Replacing transport alone cannot enable assignments.
- [Marketplace Job/Application](../../services/marketplace/src/marketplace.ts)
  and [Offers](../../services/marketplace/src/offers.ts): authoritative parties,
  revisions and accepted-offer snapshots.
- [Contract source](../../services/contract/src/contracts.ts): `AcceptedOfferSource`,
  `Contracts`; [HTTP journal](../../services/contract/src/handoff-journal.ts),
  [HTTP binding](../../services/contract/src/cross-service-wire.ts) and
  [cross-service routes](../../services/contract/src/cross-service-http.module.ts).

## Canonical identities: known fields versus missing associations

| Source | Existing exact fields / persisted representation | Meaning and required mapping |
| --- | --- | --- |
| Crew staffing request | `crew_staffing_request.id`, `owner_id`, `shift_id`, `shift_revision`, `roles`, integer `revision`, `state` | `requestId` identifies staffing, not a Job or Contract. `shiftId` is the stored UUID reference; `shiftRevision` is stored text. `[OPEN]` authoritative shift owner/source, timing/eligibility and current version verification. |
| Crew invitation | `crew_invitation.id`, `request_id`, `role_id`, `worker_id`, `state`, `expires_at`, `recipient_snapshot` | Invitation binds a worker and a role to one staffing request. `roleId` is a local staffing role UUID, not an Auth role. Accepted state is `ACCEPTED_PENDING_ASSIGNMENT`, not Contract acceptance. |
| Crew handoff work | `callerScope`, `operationId`, `requestId`, `invitationId`, `requesterId`, `workerId`, `roleId`, `shiftId`, `shiftRevision` | Exactly these nine fields; no Job/Application/Offer reference is on this wire. Do not add fields to it by convention. `[OPEN]` independently authorized durable association resolving this tuple to the owner records below. |
| Marketplace Job | `marketplace_job.id`, `publisher_id`, integer `revision`, `state` | `jobId` must resolve from the approved association, never by equating it to `shiftId`. Search metadata `shiftType` is a category, not a shift identity/version. |
| Marketplace Application | `id`, `job_id`, `applicant_id`, `job_revision`, integer `revision`, `state` | The same worker must be the persisted applicant for that exact Job. `[OPEN]` how staffing consent obtains/selects the Application and its accepted Offer; no implicit Application creation. |
| Marketplace Offer | `id`, `jobId`, `applicationId`, `publisherId`, `workerId`, `jobRevision`, `applicationRevision`, integer `revision`, `state`, `acceptedAt` | Source is `Offers.acceptedOffer(offerId)` via retained `marketplace_contract_handoff.payload`. Owner resolves acceptance; Crew cannot supply accepted terms/parties. `[OPEN]` exact immutable association to the staffing tuple and accepted-offer revision. |
| Contract | `accepted_contract.id`, `assignment_id`, `source_offer_id`, `publisher_id`, `worker_id`, `payload` | Contract owns generated `contractId` and `assignmentId`; both are distinct identities, neither is an invitation/shift/request ID. `source_offer_id` is unique. Snapshot payload carries `jobId`, `applicationId`, `jobRevision`, `applicationRevision`, `offerRevision` and accepted parties/terms. |
| Crew confirmation | `assignmentId`, `contractId`, `assignmentRevision`, `acceptedContractRevision` | Exactly these four fields. The first two come from authoritative Contract evidence; both revision fields are opaque strings on the Crew wire. `[OPEN]` reviewed provenance/encoding described below. |

Table references: unchanged [Crew 001](../../services/crew-dispatch/migrations/001_staffing.sql),
[Crew 003](../../services/crew-dispatch/migrations/003_assignment_coordination.sql),
[Contract 001](../../services/contract/migrations/001_accepted_contract.sql).
There is no ratified shift-to-Job foreign key/source in these paths. Scheduling
names elsewhere must not be treated as the missing ownership proof. Member 2 must
coordinate any authoritative shift dependency with its actual owner before sign-off.

### Revision domains stay separate

- Crew wire UUIDs are canonical lowercase hyphenated strings. `callerScope` is
  1..255 characters; `shiftRevision`, `assignmentRevision` and
  `acceptedContractRevision` are opaque strings of 1..100 characters, untrimmed,
  nonempty, without control characters. Compare exact bytes/text; do not order,
  increment, parse as numbers or coerce them. Staffing input text normalization
  is not evidence of an authoritative external version.
- Staffing `revision`, group `crewRevision` and assignment-operation `revision`
  are separate local integer concurrency counters. They are not `shiftRevision`
  or Contract revisions. `expectedRevision` on an invitation batch is the
  staffing counter, not the Job revision.
- Marketplace Job/Application/Offer revisions are integer owner versions.
  Native `Contracts` currently projects numeric `revision: 1` and
  `acceptedContractRevision: 1` for immutable accepted records; these are not
  Crew opaque tokens. Contract HTTP `HandoffBinding` is exactly
  `{offerId, offerRevision, contractRevision}` with positive integer revisions
  up to 2147483647; journal submission currently requires `contractRevision === 1`.
- Decision 3 records Member 2 format approval and Member 1's scoped position above;
  `[OPEN]` the reviewed implementation must define the explicit, versioned
  association/provenance that
  authenticates those numeric owner versions as the two opaque Crew tokens.
  Recommendation: owner-produced equality tokens tied to the exact immutable
  assignment/accepted snapshot, with independent provenance checks. Do not use
  `String(1)`, an assumed identity, a hash alone, or a locally fabricated token
  as authority. Exact format and issuers have Member 2 design approval, while owner
  lookup verification, freshness and rotation remain unapproved implementation details;
  no new DTO fields or functioning token issuer are established here.

## Existing paths and limits of reuse

| Existing route / port | Actual input or scope | Limitation |
| --- | --- | --- |
| `POST /api/v1/crew/staffing/commands` | Strict `StaffingCommand`; UUID `Idempotency-Key` | Existing Crew-local command route, not a Job/Contract mapping source. |
| `POST /api/v1/crew/assignments` | Exactly `{requestId, invitationId}`; UUID `Idempotency-Key` becomes `operationId` | Prepares local coordination only. No browser-supplied actor, worker, shift or confirmation. |
| `GET /api/v1/crew/assignments/:operationId` | Original caller scope plus exact operation | Returns local `operationId`, `status`, `confirmation`, integer `revision`; not an independently accepted assignment lookup grant. |
| `POST /api/v1/crew/assignments/:operationId/reconcile` | Exactly `{}` | Can submit once or look up attempted work; the current transport/authority deny. |
| `AssignmentTransport.submit(work, signal?)` / `lookup(work, signal?)` | Existing internal object ports | `[OPEN]` no accepting Crew receiver route, issuer/audience, action registration or deployed adapter exists. Do not invent a URL. |
| `POST /internal/contracts/handoff/accepted-offer` | `HandoffBinding` plus UUID `Idempotency-Key`; `ACCEPTED_OFFER_HANDOFF` | Existing accepted-offer flow, not a Crew dispatch grant or compatible `AssignmentWork` receiver. |
| `GET /internal/contracts/handoff/results/:requestKey` | `READ_HANDOFF_RESULT` | Existing Contract journal recovery; `[OPEN]` durable mapping from Crew operation/scope to this caller-scoped key. |
| `GET /internal/v1/contracts/assignments/:assignmentId` | Separate `READ_ASSIGNMENT` service scope | Existing exact-ID lookup, not creation, worker consent or delegated Crew dispatch permission. |
| `GET /internal/contracts/assignments/:assignmentId/membership` | `READ_ASSIGNMENT_MEMBERSHIP`, `X-Contract-Revision` | Read-only policy input; never a mutation grant. |

The [Crew membership client](../../services/crew-dispatch/src/consumer-clients.ts)
`createMembershipInputs` uses bounded Auth/session and Contract membership reads.
It supplies policy inputs only, not the missing mapping, assignment acceptance or
action authority. Do not reuse Operations lookup registration for Crew writes.
HTTP receiver success `RECORDED`/`UNKNOWN` in `HandoffJournal` is not the Crew
`CONFIRMED`/`PENDING`/`UNKNOWN`/`REJECTED` vocabulary. `[OPEN]` approve exact
translation and authoritative negative-result evidence before implementing it.

## Ownership, consent and revocation decisions

These are proposed implementation acceptance requirements, not new live grants:

1. Resolve native account/session, caller namespace and original delegation from
   independently verified server context. Browser headers, profile facts, group
   membership and a selected workspace establish none of them.
2. Crew request owner alone prepares/dispatches the existing owner flow, subject
   to exact `ATTEMPT`, `PREPARE_ASSIGNMENT`, `DISPATCH_ASSIGNMENT`,
   `RECORD_ASSIGNMENT_OUTCOME`, `LOOKUP_ASSIGNMENT`, `DISCLOSE_ASSIGNMENT` checks.
   Match the persisted invitation's worker/role/request and stored shift/version.
   `[OPEN]` require owner equality to Marketplace publisher, or approve an exact
   scoped delegation; a different owner is denied until that choice is ratified.
3. Only the invited worker may locally `ACCEPT`/`DECLINE`; owners can cancel an
   unresolved invitation. Local ACCEPT reserves capacity; it cannot accept an
   Offer or create a Contract. Native Marketplace Offer acceptance separately
   requires the persisted worker, current Job/Application/Offer bindings,
   expected revision and independent authority. Crew may not impersonate it.
4. Unaccepted invitation/request cancellation follows `CrewStaffing`. Request
   cancellation currently conflicts if accepted reservations exist. `[OPEN]`
   accepted-reservation release, post-dispatch revocation and Contract cancellation
   policy: keep denied; never delete confirmed history or free capacity merely
   because a response was lost. Authority revocation stops new dispatch/disclosure;
   it does not prove that an already submitted downstream transaction aborted.
5. Perform remote mapping/session reads before SQL locks; capture immutable
   invocation evidence. Revalidate local current action/resource/revocation and
   protected restore/freshness authority after lock waits, before writes/COMMIT,
   immediately before network dispatch, and before final disclosure. No network
   calls inside locked callbacks; no mutable-authority cache across awaits.
   Roll back uncommitted writes on denial; preserve confirmed commits even if
   subsequent disclosure is withheld. Checks are not an atomic distributed lease.
6. Stale/rebound shift, Job, Offer, parties or token association fails closed;
   never silently refresh the original operation onto a newer shift/version.
   `[OPEN]` distinguish current dispatch eligibility from historical lookup
   authority so revocation permits only separately authorized recovery.

## Idempotency, uncertainty and sanitized errors

Existing Crew coordination binds `(callerScope, operationId)` and immutable work.
The same operation/binding recovers its result; changed bindings conflict. One
assignment operation per invitation, a unique confirmed assignment identity,
immutable history, lease token/DB expiry and monotonic local revision fencing are
already present. Existing dispatch commits `attempted=true`, `UNKNOWN` and a
60-second lease before network IO. Once attempted, subsequent calls use lookup
only, including crash/lost-ACK recovery. An uncertain claim COMMIT prevents send.

The adapter must keep the original work/namespace and the approved downstream
idempotency association durably; never issue a replacement key after timeout or
UNKNOWN. Only owner-confirmed, exactly bound evidence can become `CONFIRMED`.
`lookup` null/malformed/mismatched output becomes UNKNOWN; it does not authorize
resend. Existing transport deadline is 3000ms, configurable only 1..3000ms.
Late outcomes cannot rewrite the recorded result; late rejections are observed.
This is not provider cancellation or an aggregate in-flight quota. `[OPEN]`
approve aggregate budgets, retained recovery capacity and non-settling-call policy.

For any future HTTP adapter: `parseAssignmentOutcome` requires strict UTF-8/JSON,
duplicate-key rejection, exact schemas/work echo and an 8192-byte response cap;
enforce the cap while streaming, reject redirects/compression and independently
verify caller/audience/action/resource proof. Object-port equality is not proof.

| HTTP | Current boundary / proposed alignment |
| --- | --- |
| 400 | Crew `INVALID_REQUEST`: malformed schema/ID/duplicate key. Do not classify invalid input as an authorization grant. |
| 401 | Decision 4 approves fixed `SESSION_INVALID` only for verified native invalid/expired/revoked user sessions; service-proof failures and unclassified upstream 401s remain sanitized 503. Current `DomainErrors` does **not** map a 401 to this code: it preserves status but emits `DOMAIN_UNAVAILABLE`. `[OPEN]` a future adapter must explicitly implement/test the approved boundary, not claim it already exists. |
| 403 | Crew `FORBIDDEN`: authenticated caller lacks the exact action or ownership/delegation; never reveal foreign account details. |
| 404 | Crew `NOT_FOUND` if thrown; proposed foreign/missing mapping resources must be concealed equally. Current coordinator often uses 409 for missing local operations; no existing 404 mapping source is claimed. |
| 409 | Crew `CONFLICT`: changed original binding, stale version, lost/active claim or invalid lifecycle. Pending/unknown evidence is not a fresh-operation permission. |
| 503 | Crew `DOMAIN_UNAVAILABLE`: missing mapping/authority, timeout, invalid upstream evidence or storage failure. Internal parser/deadline code `ASSIGNMENT_UNAVAILABLE` is not forwarded as raw provider detail. |

Source: [DomainErrors](../../services/crew-dispatch/src/http-boundary.ts).
Keep fixed codes, no-store, and no raw upstream messages, SQL, credentials,
cookies, tokens or PII in responses/logs. Current Contract endpoints have their
own fixed codes; `[OPEN]` agree a per-status allowlist without relaying their bodies.
Do not turn service-proof failure into a false user-session revocation claim.

## Next PR split and approval checklist

**PR A — Member 2: authoritative mapping contract/source.** Review this proposal
with the shift owner. Resolve each `[OPEN]`: immutable shift/Job/Application/
accepted-Offer/Contract association, parties and delegation, both opaque token
domains, scoped issuer/audience/actions, idempotency-key association, negative/
uncertain outcomes and historical recovery. Extend the actual owner source and
its durable mapping only in a separate scoped PR; an HTTP path/schema must be
specified and approved there, not inferred from the existing Contract receiver.
Require exact replay vs changed binding, wrong worker/owner/job/shift, stale
versions, post-lock/pre-COMMIT revocation and lost-ACK native PostgreSQL/HTTP tests.
Do not reopen worker acceptance or widen lookup grants to implement dispatch.

**PR B — Member 4: reviewed adapter and explicit Crew attachment, after PR A.**
Implement an `AssignmentTransport` against that approved source; reuse strict
schemas, bounded calls, immutable work and lookup-only recovery. Explicitly wire
both assignment authority and transport through `CrewModule` in an opt-in
composition; keep normal `main.ts` startup denied. Test missing bindings, exact
proof scopes, timeout/late settlement, retained capacity, rejection/uncertainty,
cross-request/party/shift mismatch, lease loss and final-disclosure denial.
Run existing `test/assignment-contract.cjs` and `test/assignments.cjs`, HTTP tests,
build/typecheck/lint and new joint native integration before any local acceptance.

- [ ] Member 2: approve owner mapping/source, revision provenance and scoped actions.
- [ ] Member 4: approve adapter, attachment, aggregate budgets and recovery semantics.
- [ ] Shift owner / Members 2+4: approve shift freshness, consent/revocation policy.
- [ ] Joint: independently protected restore authority, restricted-role provisioning,
  migration review if required, native E2E and separate activation sign-off.

This PR changes only this document. Existing migrations, including
`005_read_locks.sql`, nine-role defaults, Admin/MFA panels, production User binding,
Crew dispatch defaults, marketplace metadata flags, `DOMAIN_ATTACHMENT_READY=False`
and `CHAT_REDACTION_RELAY_ENABLED=false` remain unchanged. Approval of this design
alone cannot enable the denied Crew transport or authorize production deployment.

## Isolated Member 2 owner-source validator (follow-up)

Historical implementation baseline: `origin/main 782d60e` (after #392-#395).
At that increment, shift ownership, durable association, opaque revision
provenance and Crew caller registration remained `[OPEN]`; no approval was implied
by the validator. The current decision record above now captures scoped design
agreements/proposals, without resolving the outstanding implementation approvals.

[`CrewOwnerSource`](../../services/contract/src/crew-owner-source.ts) is an internal,
read-only validator, not PR A's complete mapping implementation. It is not imported
or attached by normal Contract startup, an HTTP module, CrewModule or an assignment
transport. Its default `DeniedCrewOwnerAuthority` and owner-snapshot source deny.
No endpoint, registration/action grant, environment flag, new persistence, migration,
assignment creation or production accepting provider is added.

The in-process candidate ports are deliberately not an approved external contract:

- `read(proof, work)` snapshots the existing exact nine-field Crew work tuple.
  It does not accept caller-supplied Job/Offer/Contract IDs, parties or tokens as
  additional work fields. Raw-wire duplicate-key/UTF-8/size validation remains at
  the existing Crew boundary; an object port does not claim to validate raw JSON.
- A future reviewed `CrewOwnerAuthority.resolve` must independently authenticate
  native caller/session and produce an original, authorized association plus a
  synchronous current-authority check. Parsing/equality, identifiers, membership,
  profile facts or a fabricated local association grant no authority. The actual
  shift/publisher owner-or-delegation rule is **not implemented or approved** by
  this port. Default resolution denies; the accepting provider remains absent.
- Candidate association fields reference existing owner concepts: original work,
  existing `{offerId, offerRevision, contractRevision}` handoff binding, Job and
  Application IDs/revisions, and Publisher/Worker account IDs. The validator
  copies/freezes these and grant ID/version per request; the local check receives
  that immutable evidence explicitly. A future provider must enforce exact caller,
  requester/owner/delegation, shift/version, role/invitation/consent and revocation/
  restore authority. This is not a wire proof, signed token format, registration,
  persisted association schema or approval of an in-memory production registry.
- The existing `AcceptedOfferSource` supplies the owner snapshot. The pure
  `acceptedOfferSnapshot` parser is shared with `Contracts`; parsing itself grants
  nothing. Expected Job/Application/Offer versions and native parties must match.
  The existing `accepted_contract` row must match the exact canonical accepted
  snapshot and parties. No query creates or repairs a missing Contract.
- Output is original work/handoff plus native assignment metadata: actual
  `assignmentId`, `contractId`, `CONTRACT_ACCEPTED`, numeric `revision` and
  `acceptedContractRevision`. Numeric versions retain the current native value 1.
  There is **no** `AssignmentOutcome`, `CONFIRMED` status or opaque Crew confirmation
  token. Member 4 cannot treat this object as the denied transport's confirmation.

Only an authority-confirmed absence yields internal `404 NOT_FOUND`. Missing or
unavailable authority yields `503 DOMAIN_UNAVAILABLE`, never permission to replace
an operation. Changed original work, parties, expected versions or retained native
snapshot yields `409 CONFLICT`; no silent rebinding or revision refresh occurs.
Separately verified invalid user session yields `401 SESSION_INVALID`, and denied/
revoked resource authority yields `403 FORBIDDEN`. Service-proof/permission failures
and unclassified 401s become unavailable rather than falsely revoking a user
session. Every provider error body is replaced with fixed metadata-free codes.
These are internal exception projections, **not newly mounted HTTP responses**.
Crew's `DomainErrors` 401 projection gap remains `[OPEN]` for the reviewed adapter/
boundary follow-up; this source PR changes no Member 4 runtime files.

Local checks run after authority/owner-source awaits and after SQL acquisition/waits,
before disclosure. There are no writes, held-lock callbacks or COMMIT path here;
PR A's future writer ordering/fencing requirements remain open. The read is bounded
at 3000ms (configurable 1..3000) with four retained in-process permits. Timed-out
work cannot resume into SQL/disclosure; permits remain occupied until underlying
work settles. These candidate bounds are not accepted aggregate/production budgets.
Exact read retries return the same retained owner IDs without writes. This is
read-only idempotence, **not** a durable Crew-operation/downstream-key journal.

### Evidence and remaining approval checklist

The new [source tests](../../services/contract/test/crew-owner-source.cjs) use real
Contract PostgreSQL storage and a generated restricted SELECT-only LOGIN. Native
accepted records are seeded through `Contracts`; shift/grant/Marketplace source
associations are explicitly synthetic operator fixtures, not a real shift owner
or live caller registration. Tests cover exact retries, wrong work/parties/versions,
401/403/404/409/503, denied defaults, bounded late work and SQL-lock-wait revocation
of grant A while independent grant B remains valid. No assignment count increases
during reads. Existing acceptance/replay/runtime tests remain required.

| Decision | Follow-up status |
| --- | --- |
| Authoritative shift owner, timing, eligibility, current version | Decision 1: Member 2 design approved, Member 1 no BFF objection; Marketplace table/lookup unimplemented; timing/lifecycle/provisioning acceptance remains open |
| Durable work-to-Job/Application/accepted-Offer association and consent selection | Decision 2 `[APPROVED — DESIGN DIRECTION]`; schema, creation authority, consent/lifecycle review and writer/store remain open |
| Requester/Publisher ownership or exact scoped delegation | `[OPEN]` unchanged; accepting authority absent |
| Shift and both opaque Crew confirmation revision-token formats/provenance/rotation | Decision 3: Member 2 exact format approved, Member 1 principle approved/no BFF objection; owner binding/provisioning review remains open; no tokens emitted |
| Crew receiver path, proof, issuer/audience/action registration and per-status translation/401 alignment | Decision 4 `[401/503 APPROVED; REGISTRATION PROPOSED]`; method/path/resource grants and boundary implementation remain open; no HTTP receiver/adapter attached |
| Durable downstream idempotency-key association, negative/uncertain result translation and historical grants | `[OPEN]` unchanged; no submission/recovery mutation |
| Accepted-reservation cancellation/release and post-dispatch revocation | `[OPEN]` unchanged; no lifecycle change |
| Aggregate budgets, retained recovery capacity, non-settling-call policy, independent restore authority/provisioning and joint E2E/activation | `[OPEN]` unchanged; local bounds/fixtures are not approval |

Implemented readiness only: exact existing owner-record comparison, fixed local
errors, immutable per-request evidence, SELECT-only native reads and bounded
default-denying ports. The scoped approvals above do not approve unresolved
implementation/provisioning details or runtime acceptance. Member 4's
assignment transport/authority remains denied until its separate reviewed follow-up;
even that follow-up cannot bypass the outstanding PR A source/provenance approvals.

Verification for this isolated increment: 33 Contract tests (including 10 owner-source
cases) and nine runtime/default-deny tests passed on disposable PostgreSQL 17.
Build, typecheck, repository-convention Contract lint, CJS syntax, documentation
links and whitespace checks passed. The test container and generated role/schema
were removed. No tests are represented as a live shift-owner/Marketplace/Crew
HTTP composition, and no activation or production provisioning was performed.
