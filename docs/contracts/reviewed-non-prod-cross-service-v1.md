# Reviewed non-production cross-service HTTP contract v1

**Status: implemented candidate transport; NOT cross-member ratification or activation.**
Base `d6dfa5d02c88793bb9a36707510d1c15a550a5b1` includes merged #322.
The four paths/actions below are requested design bindings. Caller registrations,
owner adapters, delegation/disclosure, replacement and revision mappings remain
pending where stated. No production grant follows from this document's filename.

## Scope and authority

Only explicit `CORE_SPINE_RUNTIME_PROFILE=REVIEWED_NON_PRODUCTION` plus trusted
in-process `ContractRuntimeComposition.crossService(pool)` supplies these adapters.
DISABLED is default; production rejects the reviewed composition. Missing options,
independent grants or sources deny. Normal CLI installs no accepting composition.
`RecoveryRestoreAuthority` remains default-denying. A key file/profile is not a
restore fence, user delegation, ownership proof or policy acceptance.

Existing `/internal/v1/contracts/assignments/{UUID}` / READ_ASSIGNMENT remains a
separate Operations lookup, with `revision` and `acceptedContractRevision` distinct.
There is no path/action alias from that permission to the new routes.

| Method / exact path | Intended caller | Action | Identity / audience / approval |
| --- | --- | --- | --- |
| POST `/internal/contracts/handoff/accepted-offer` | Marketplace backend | ACCEPTED_OFFER_HANDOFF | Exact issuer/subject/Contract audience/public kid supplied by reviewed registration; no approved literal binding on main, pending. Not BFF identity. |
| POST `/internal/contracts/handoff/replacement` | Operations | REPLACEMENT_CONTRACT_HANDOFF | Existing local identity `urn:gigzlk:local:service:operations`, Contract audience `urn:gigzlk:local:contract` is approved for READ_ASSIGNMENT only. New action/linkage remains denied even after valid authentication. |
| GET `/internal/contracts/assignments/{assignmentId}/completion-evidence` | Payment, Reviews separately | READ_COMPLETION_EVIDENCE | Independent issuer/subject/audience/action registration and owner disclosure grant pending for each. |
| GET `/internal/contracts/assignments/{assignmentId}/membership` | Chat, Notification, Dispute, Learning, Crew separately | READ_ASSIGNMENT_MEMBERSHIP | Per-consumer registration, delegation, purpose and field list pending. No ML registration inferred. |
| GET `/internal/contracts/handoff/results/{requestKey}` | Original Marketplace caller; future Operations only for its own approved operation | READ_HANDOFF_RESULT | Separate result-disclosure action, original issuer/subject/audience namespace and exact key; no enumeration, creation or replacement permission. |

`HttpRegistration` is a trusted host composition argument, not a new environment
manifest format or deployment grant. It uses the existing `{issuer,subject,audience,
keys}` identity shape. Consumer/action combinations are restricted in code; no
wildcards and no key sharing across independent issuers. Source key configuration
and current grant resolution remain independent.

Native Contract RSA verification/replay was extracted from the existing receiver;
legacy route policy remains exact GET-only. New GET routes have their own exact
method/path/action registry. **Auth's POST-only policies were not widened.**
RS256, registered RSA public keys >=2048 bits, exact identity/audience, bounded
JWT segments, canonical 32-hex jti and durable replay retain the existing validator.
Every network attempt uses a fresh assertion. Replay IDs are consumed once;
repeated local checks do not re-admit the incoming assertion.

Grant resolution is independently required. Immutable per-invocation evidence
binds grant ID/version/issuer, caller issuer/subject, receiving audience, action,
resource and validity interval. Its synchronous checker receives that exact frozen
evidence on every ADMIT/MUTATION/DISCLOSURE check, including after waits. Grant
validity is bounded by assertion expiry; no individual-assertion revocation protocol
is invented. Live provisioning, freshness/restore ordering and accepting grant
providers remain pending. Test fixtures are not runtime authority implementations.

## Canonical transport and errors

UUIDs: lowercase 36-character canonical text. Revisions: JSON integers
1..2147483647. One `Authorization: Bearer <service assertion>` header. POST JSON
is <=4096 UTF-8 bytes, duplicate keys rejected; unknown properties rejected.
No supplied caller ID, snapshot, credentials, terms or participant role is authority.
All responses use `Cache-Control: no-store`; the server-only client caps responses
at 8192 bytes and follows no redirects. Request keys/references are server-only.

| HTTP | Code / interpretation |
| --- | --- |
| 200 | Strict RECORDED/UNKNOWN result or authorized read projection below. Recording is acceptance only, not activation. |
| 400 | CONTRACT_REQUEST_INVALID: malformed local schema/header; no new operation intentionally admitted. |
| 401 | SERVICE_AUTH_INVALID: invalid/expired/replayed service proof; never SESSION_INVALID. |
| 403 | SERVICE_ACCESS_DENIED: action/registration denied; may also withhold a post-commit response. Not evidence of failed business commit. |
| 404 | CONTRACT_CONTEXT_NOT_FOUND: concealed denied/missing read context. Never approval or permission to create. |
| 409 | HANDOFF_BINDING_CONFLICT / CONTRACT_BINDING_CONFLICT / EVIDENCE_BINDING_INVALID: immutable association/revision conflict; no replacement identity. |
| 503 | CONTRACT_AUTHORITY_UNAVAILABLE / SNAPSHOT_AUTHORITY_UNAVAILABLE / OWNER_AUTHORITY_UNAVAILABLE / HANDOFF_ADMISSION_DISABLED / HANDOFF_CAPACITY_UNAVAILABLE / CONTRACT_UNAVAILABLE / REPLACEMENT_POLICY_PENDING: unavailable or uncertain. Preserve original key. |

No error, missing lookup or UNKNOWN result authorizes a new key/contract. The
client conservatively returns RECOVERY_PENDING for uncertain/nonconforming results;
409 binding conflict is distinct. It never retries POST automatically.

## A. Accepted-offer handoff and exact reconciliation

Single `Idempotency-Key: <UUID>` header; exact body:

```json
{"offerId":"11111111-1111-4111-8111-111111111111","offerRevision":2,"contractRevision":1}
```

These values are examples only. `contractRevision` is a **candidate expected
immutable accepted-contract revision**, currently 1 on main. Mapping this proposed
wire name to existing `acceptedContractRevision` requires joint acceptance; it is
not `offerRevision`, mutable assignment `revision`, activation or completion state.
Other expected values conflict; no revision is silently advanced.

Marketplace `prepareAcceptedOfferHandoff` reads its original durable
`marketplace_contract_handoff`; candidate business-key rule is the persisted offer
UUID, scoped by verified Marketplace identity. `deliverAcceptedOfferOnce` performs
one explicit send; imports/startup start no publisher. Browser input must not
choose deployment revision policy or signing identity.

Contract independently resolves the accepted snapshot via the owner source port
before taking mutation locks. Missing source denies; a signed caller cannot submit
its own snapshot. The normalized original snapshot/revision is bound to recording;
changed source between reservation and write is rejected by #322's local guard.
No network work occurs under the request-control/recording locks.

Additive `004_http_handoff.sql` installs an initially disabled control, no numeric
retention budget, and immutable retained request rows. Owner must review/select
budgets before explicit disposable activation. Namespace is issuer + request key;
retained subject/audience must also match. Changed identity, action/body or snapshot
cannot overwrite it. Duplicate recovery is preserved at capacity. There is no
automatic expiry, deletion, key reuse or cleanup; privacy/release/restore policy
remains pending. Snapshots contain private terms/prices and require service-only
storage; they contain no raw credentials or assertion tokens.

Reservation must be confirmed before guarded Contract recording. They are separate
local transactions, **not** an assumed distributed/HTTP transaction. An uncertain
reservation ACK does not proceed automatically. A record commit can succeed before
response/journal acknowledgement; its immutable source-offer association remains
recoverable. Concurrent identical requests yield one Contract through existing
source-offer uniqueness and guarded transaction checks.

Success, exact fields:

```json
{"status":"RECORDED","requestKey":"11111111-1111-4111-8111-111111111111","offerId":"11111111-1111-4111-8111-111111111111","offerRevision":2,"contractRevision":1,"contractId":"22222222-2222-4222-8222-222222222222","assignmentId":"33333333-3333-4333-8333-333333333333"}
```

Reconciliation GET requires a fresh READ_HANDOFF_RESULT assertion/grant. It performs
only reads and joins the original retained snapshot to authoritative immutable
Contract state. It does not call recording or fetch deleted credentials. Existing
result disclosure requires current permission independently of new mutation rights.
A missing/mismatched/unresolved record returns only
`{"status":"UNKNOWN","requestKey":"<original UUID>"}`; **confirmed absence is
not implemented or inferred**. Wrong namespace cannot disclose another result.
Manual POST retry is only the same retained operation/binding under current write
authority; no automatic resend on timeout, unavailable lookup or UNKNOWN.

## B. Replacement intake — denied

The mounted route strictly parses this candidate envelope: offerId, offerRevision,
contractRevision, originalAssignmentId, originalContractId,
originalContractRevision, replacementRequestId (UUID/revision types above), plus
Idempotency-Key. Separate Operations action is required. It then returns
503 REPLACEMENT_POLICY_PENDING without invoking a permissive replacement source,
creating a request row, cancelling/activating an original or recording a contract.

Member 3's existing ReplacementTransport also requires workflow/candidate/time
associations and exact-result finality. Owner eligibility, acceptance/capacity proof,
canonical revision mapping and that wire reconciliation must be agreed before an
accepting implementation. A valid replacement happy path is **not** claimed.

## C. Completion read — owner adapter pending

Single `X-Contract-Revision: <canonical positive integer>` header, no body/query.
Grant and local assignment/revision checks precede owner reads; current disclosure
is rechecked afterward. The default owner port denies; Contract creates no approval
store. Candidate strict approved projection: assignmentId, contractRevision,
status=`APPROVED`, submissionId, submissionRevision, approvalId. For PENDING/MISSING/
REJECTED/REVOKED, only assignmentId, contractRevision, status. No fake IDs for missing
evidence and no interpretation as payment eligibility.

These proposed statuses/projection are not a claim of consumer compatibility.
Operations currently lacks the expanded proof; Payment additionally needs approvedAt,
approvedBy/worker binding and Reviews has its own eligibility policy. Member 3 owner
and Members 2/4 must accept the exact interface and grants before native attachment.

## D. Membership read — consumer policy pending

Same revision header, no body/query. Candidate exact response: assignmentId,
contractRevision, fields. Only explicitly granted fields may appear: eligible
(boolean for membership disclosure only), participantAccountIds or
recipientAccountIds (<=8 canonical UUIDs). Returned IDs must belong to the stored
assignment parties. Extra/incorrect fields fail unavailable, not silent leakage.
Each consumer receives an independently approved field list; none is granted by
merely being registered. Default owner denies; historical/replacement/Admin access
and wider recipient roles require review. Membership supplies no delivery, dispute,
learning, schedule or crew-mutation right.

## Budgets, review and execution limits

Candidate client deadline is one encompassing 5000ms including current check,
signing, connection/TLS, transmission, receipt and strict validation, with no hidden
retry. Separate phase caps are not claimed enforced. Reservation SQL uses lock
250ms and statement 1500ms; existing service pools bound acquisition/queries.
Source/grant/owner adapters, total server/ingress deadline, aggregate capacity and
protected restore/fence ownership still need reviewed deployment values/adapters.
There is no deployed accepting composition. A final clock check is not proof of
physical COMMIT before expiry. Late/withheld results preserve original identity.

Tests use real PostgreSQL, native RSA/replay, actual runtime controllers and client,
and a real persisted Marketplace acceptance. Grant/expanded evidence owner fixtures
are synthetic and absent from runtime providers. Replacement remains denied even
with a valid test service assertion. Deployment, production keys, dispatch and
activation are not authorized by transport tests or this specification.

Verification for this candidate: Auth 885 unit and 86 HTTP tests passed;
Contract 23 regression tests passed in the owned PostgreSQL harness; candidate
HTTP tests 7/7 passed (fixture gigzlk-member2-core-PZvHam). The complete Core
Spine harness also passed User/Marketplace/Contract runtime, native assertion,
Kafka and restricted-role database-isolation checks. Both affected service
builds/typechecks, source lint and whitespace checks passed. The final direct
Contract npm test invocation lacked its fixture URL and could not run; the
fixture-managed regression run above supplies that evidence. No external
consumer suites or complete JNP rerun is claimed. Owner/grant fixtures are
synthetic; these results do not ratify cross-member policies or activate runtime.

Composition requires an explicit receiving Contract audience; every registered caller must match it. Current immutable grant evidence also binds the verified keyId and assertionId. No audience is inferred from caller input.


## PR #323 authority/binding corrections

The Marketplace client rechecks its original captured synchronous authority after
asynchronous signing and immediately before fetch, with no intervening await.
The current-authority provider must validate the same principal, registration/key
version, audience and action captured by the signer, including expiry/revocation;
it must not substitute a newly selected registration. No accepting provider is
introduced here. This prevents dispatch after changes observed during deferred
signing, not atomic authorization across remote processing. The immutable original
handoff request/key and original callback/signer remain unchanged on failure.

Both membership account-ID collections are independently checked against worker_id
and publisher_id read from the exact persisted assignment at the supported immutable
contract revision. Each collection rejects duplicates and foreign IDs. Authorised
subsets and overlap between collections are valid. This schema has no role-labelled
objects: such objects/extra role fields are rejected rather than inferred or silently
accepted. Invalid owner responses return only MEMBERSHIP_UNAVAILABLE (503), with no
partial membership payload. Per-consumer field grants remain independently required.

Correction verification: deferred-signing regression tests 4/4; native
HTTP/PostgreSQL handoff/membership tests 8/8 (fixture gigzlk-member2-core-YbJRAa).
Full owned Core harness passed (gigzlk-member2-core-Ar8CSK): Marketplace 64,
Contract 23, both runtime suites 9 each, Kafka 1, native assertion 2,
reviewed runtime HTTP 9, User-profile 1 and offer/Contract 1, plus Auth
persistence scripts and restricted database-role isolation. Both affected tsc
builds/typechecks, Core source lint, CJS syntax and diff whitespace passed.
Deferred-signing tests mock transport/authority; membership tests use actual
HTTP, native assertions and PostgreSQL with synthetic grant/owner adapters.
No accepting production authority, deployment, migration activation, or
full unchanged Auth/JNP/other-member suite rerun is claimed.
