# Member 2 Slice 4 — supported Contract boundary and pending handoff contracts

Base `f9229e6c6736a1790ca35a18a7505a63efbe10a6`. API metadata and ancestry verify
#319 `c0b8f83`, #320 `a8bf62f` and #321 `f9229e6` merged. This is a **partial**
Slice 4 implementation; none of the four requested new HTTP actions is approved
by those merges. No accepting endpoint/client is invented from a proposed name.

## Implemented delta

- `ContractAcceptanceAuthority` is an optional internal synchronous fence, bound
  per invocation to the original offer ID, persisted-source offer revision and
  canonical normalized snapshot SHA-256. It is not a wire proof or a caller ID.
  Admission still uses existing RECORD_ACCEPTANCE and independent AcceptedOfferSource;
  request-supplied parties, terms, snapshots and revisions are not accepted as authority.
- With that port, accepted snapshot insertion uses a real PostgreSQL transaction,
  existing unique source-offer identity, local checks before writes, after unique-index
  waits, before COMMIT and current disclosure after confirmed COMMIT. No network work
  runs under locks. Same existing snapshot returns the original IDs without new
  mutation permission; changed snapshots conflict. No cleanup/history migration.
  Internal legacy calls remain compatible; no runtime accepting HTTP grant is installed.
- Current Operations lookup resolution is explicit and canonical. The pending action
  names are not aliases of READ_ASSIGNMENT or RECORD_ACCEPTANCE. Real HTTP/crypto/replay
  tests reject unrelated consumers and retain the existing seven-field projection.

This does **not** implement a caller-scoped HTTP idempotency ledger, exact-operation
status lookup or a new accepted-offer transport. Internal one-contract-per-offer
uniqueness is not that protocol. Lost COMMIT acknowledgement tests reuse the original
internal offer identity only; missing/denied/unavailable HTTP lookup still cannot
justify replacement. Contract creation remains CONTRACT_ACCEPTED, not activation.
The existing acceptedContractRevision 1 and offerRevision remain distinct; no
`contractRevision` wire alias is added or synthesized.

## Actual interfaces and remaining decisions

| Requested interface / consumers | Verified baseline and exact missing decision | Owner |
| --- | --- | --- |
| ACCEPTED_OFFER_HANDOFF: Marketplace → Contract | Marketplace persists `marketplace_contract_handoff`; Contract has an internal source port only. Need exact submit/result lookup URI/schema, receiving identity/action, caller-scoped key, snapshot verification, revision ownership, absence/finality and bounded recovery contract. No native HTTP client exists to reuse. | Members 2/3, Member 4 provisioning/budgets |
| REPLACEMENT_CONTRACT_HANDOFF: Operations → Contract | `ReplacementTransport.Handoff` carries operation/workflow/original assignment/application offer/candidate/times; transport always unavailable. Required original contract/revisions, cancellation/replacement authority, acceptance/capacity proof and final-no-assignment semantics are unapproved. READ_ASSIGNMENT grants none of these. | Members 2/3/4 |
| READ_COMPLETION_EVIDENCE: Payment / Reviews | Operations `ApprovedCompletion` returns submissionId/approvedAt and query binds assignment/worker/publisher. Payment additionally requires contractRevision, submissionRevision, approvalId, approvedBy and worker; Reviews policy uses contractId/acceptedContractRevision/completionId. Need agreed owner lookup, approval status/revocation/absence and disclosure. Contract must not fabricate or store competing completion evidence. | Member 3 evidence owner, Member 2 binding, Member 4 registration |
| READ_ASSIGNMENT_MEMBERSHIP: Chat | Existing Chat boundary names CONVERSATION_MEMBERSHIP_LOOKUP unresolved. Assignment participation is not conversation membership/message permission. | Members 2/3 |
| Same: Notification | RecipientInboxAuthority still denies; recipient/disclosure resolution is not a participant directory or delivery approval. | Members 2/3/4 |
| Same: Dispute | DisputeHttpAuthority/authorization deny; dispute-opening and admin rights remain separate from membership. | Members 2/4 |
| Same: Learning | Catalog/learner/reviewer authority ports remain independently denied; no assignment-based eligibility/disclosure grant agreed. | Members 2/4 |
| Same: Crew Dispatch | AssignmentTransport is internal/pending. Crew uses string assignment/accepted revisions and owns coordination, not assignment creation. No implicit conversion or invitation-as-contract handoff. | Members 2/4 |
| ML | Consumer source/purpose/visibility/ownership grants are independent; no reviewed generic membership need or registration. | Member 4 with source owners |

These are concise missing decisions, not acceptance of a new API proposal. No
approval status enum, replacement lifecycle, contractRevision conversion or audience
identity is invented. The approved read remains Operations GET
`/internal/v1/contracts/assignments/{UUID}`, action READ_ASSIGNMENT, canonical UUIDs,
integer `revision` and `acceptedContractRevision`, exact issuer/subject/Contract audience,
RS256 registered public keys, expiry and durable fresh-assertion replay protection.
It grants no participant action, mutation, activation, completion approval or payment.

The [existing assertion template and scope notes](../../services/auth/config/examples/README.md)
retain the actual parser format. No unapproved active example or new Auth service
issuer slot is introduced. Service assertions identify a caller; they do not establish
browser continuity, delegated permission, profile eligibility or protected restore.

## Verification and limits

`node infrastructure/member2/check-core-spine.cjs --cross-service-contracts-only`
uses task-owned PostgreSQL and real Contract HTTP/signature/replay/storage checks,
Marketplace tests and the existing real Auth/User/Marketplace composition/handoff
checks. It starts no Kafka container or background worker. The focused fixture mode
is explicit and does not replace normal runtime/production tests or their deadlines.

New tests: concurrent identical internal acceptance, changed snapshot conflict,
observed unique-index lock wait with authority revocation and rollback, lost commit
ACK with original result recovery, confirmed commit with withheld disclosure, pending
action escalation denial and unregistered consumer rejection. Local authority/source
fixtures are synthetic, labelled, and absent from runtime composition. Internal
handoff tests are not an approved HTTP handoff or combined restricted-role proof.

Run existing build scripts/typechecks/lint and Auth unit/HTTP suites separately.
No public consumer interface changed; no external consumer suite or broker processing
success is inferred from these tests. Results are recorded in the PR and trackers.

DISABLED remains default. Production/normal restore deny. Database/outbox controls
and migrations are unchanged and disabled by default. No dispatch, provisioned grant,
scheduled worker, deployed route or session retirement is enabled. A final local
clock check cannot guarantee a physical commit before permit expiry.

### Recorded verification — 13 December 2026

- Builds/strict typechecks: Auth (including Prisma generation), User dependency,
  Marketplace and Contract passed. Core lint, maintained Auth source/test lint and
  production typing, CJS syntax and whitespace passed.
- Auth `npm test -- --runInBand`: 885 tests / 61 suites; `npm run test:e2e -- --runInBand`:
  86 tests / 9 suites passed.
- Final `--cross-service-contracts-only --contract-only`: 23 Contract unit/HTTP/
  PostgreSQL tests passed, including guarded recording and pending-scope denial.
- Initial focused run passed Marketplace's 60 tests, real Auth persisted Operations
  session check, two assertion tests and nine native Auth/User/Marketplace tests.
  Its final handoff fixture failed on an already-existing table, not a passing run.
  The fixture isolation was corrected; the targeted `--handoff-only` rerun passed
  the persisted-source handoff test with the new guarded writer enabled.
- Standalone runtime process suites, unchanged Kafka integration, full Auth/JNP
  persistence review and external Java/Python consumer suites were not rerun in
  this slice. No consumer HTTP schema changed; existing Operations response fields
  remain unchanged. These omissions are not reported as successful checks.

The named full focused command covers all checks above in one fresh fixture;
`--contract-only` and `--handoff-only` explicitly select subsets for failure-focused
reruns. All fixtures are owned and stopped; no shared records were reset. Hosted
checks are separate. This evidence is not a reviewed new transport or live grant.
