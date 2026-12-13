# Member 3 Slice 4 candidate Contract-read consumers

Baseline: `f8140afed5074f753b856a4ce0830caf475a3093`, merge of #323,
including review fix `5c9348f9f2821a11738d6e74325c6b51299fe0cd`.
Branch: `feat/phase2-slice4-m3-consumer-wiring`. **Partial / Draft; no activation.**

## Contract inspection and exact blocking differences

The authoritative [#323 specification](../contracts/reviewed-non-prod-cross-service-v1.md)
explicitly says **implemented candidate transport; NOT cross-member ratification or
activation**. A merge and the document filename do not supply approval. The
[Member 2 boundary inventory](../api/member2-slice4-cross-service-contracts-v1.md)
records the independent grants and model differences. Therefore this slice does
not install accepting clients as runtime authority or claim complete HTTP wiring.

| Consumer | Candidate #323 read | Missing acceptance / model facts |
| --- | --- | --- |
| Payment | GET `/internal/contracts/assignments/{assignmentId}/completion-evidence`, `X-Contract-Revision`, READ_COMPLETION_EVIDENCE | Independent Payment issuer/subject/audience/action/delegation/disclosure registration; approvedAt, approvedBy and workerAccountId required by existing exact Payment evidence are absent. Do not synthesize them from a request or discard them. |
| Reviews | Same GET and header, independent Reviews grant | No contractId or authoritative participant/direction projection; completionId mapping and the current command's submission/approval references remain undefined. ApprovalId is not silently renamed completionId. Rating, duplicates, moderation/visibility and PRIVATE_ML_APPROVED policy are independent. |
| Chat | GET `/internal/contracts/assignments/{assignmentId}/membership`, same header, READ_ASSIGNMENT_MEMBERSHIP | Separate consumer identity/audience, field list, delegation/current lifecycle, role binding, room membership and action/disclosure grants. An unordered account list is not labelled worker/publisher evidence. |
| Notification | Same membership GET/header, independently granted fields | Separate producer/event namespace, recipient/purpose/current disclosure policy and authoritative assignment-to-event binding. Membership is neither producer authority nor permission to deliver. |
| Operations | Existing GET `/internal/v1/contracts/assignments/{assignmentId}`, READ_ASSIGNMENT | Existing lookup composition retained. Replacement POST `/internal/contracts/handoff/replacement` returns REPLACEMENT_POLICY_PENDING; exact handoff finality/linkage and mutation grants remain unratified. |

No new environment issuer/audience literals, grants, key-file formats or delegated
HTTP header are invented. Registered service RS256 proofs, bounded validity and
fresh canonical jti/replay consumption remain receiver responsibilities under the
existing Contract verifier. No Auth session-check permission is reused. Key
selection, registered caller/action/audience, current delegation, expiry/revocation
and resource permissions must be independently checked by a future reviewed host.

## Implemented independent plumbing

Payment, Chat and Notification each retain independently buildable/containerized
service sources: `candidate-contract-read.ts` contains the same small candidate
read transport, with a common cross-service regression harness. It is intentionally
not a second Marketplace handoff writer or a replacement Operations client; those
protocols have different mutation/recovery and Auth contracts. No imports cross a
service's standalone Docker build context and no new runtime package is required.

Explicit construction requires REVIEWED_NON_PRODUCTION, test/development and a
trusted fixed HTTPS origin (HTTP only for loopback), plus separately provided
synchronous `current(binding)` and asynchronous `assertion(binding, signal)` ports.
There is no environment loader or accepting implementation of those ports. The
immutable binding contains original issuer, subject, audience, registration revision,
delegated account, assignment/revision, exact GET path and action. The captured
current port must validate that exact original registration/key/session/policy,
never resolve a replacement identity. Its return must be synchronous void.

Each explicit call invokes the signer again, checks current authority immediately
after signing with no await before fetch, disables redirects, caps UTF-8 response
bytes at 8192, rejects duplicate keys/extra fields and checks current disclosure
after strict validation. One encompassing 5000ms deadline includes signing, fetch
and body reads; even a port ignoring AbortSignal cannot keep the caller waiting.
A monotonic elapsed-time check also blocks overdue dispatch/disclosure before the timer callback can run. No automatic retry, database operation, worker, outbox write or dispatch occurs.
The deadline is a candidate protocol budget, not an approved deployment SLO.

401/403 from Contract become internal CONTRACT_SERVICE_AUTH_UNAVAILABLE, never
SESSION_INVALID. A read 404 becomes CONTRACT_CONTEXT_NOT_FOUND; other transport,
schema, binding and timeout failures become CONTRACT_UNAVAILABLE. These are safe
internal exceptions, not newly ratified public HTTP mappings. Error payloads and
credentials are never logged or returned. Future API mapping remains an owner gate.

Payment's `CandidateCompletionContextClient` checks exact assignment, contract,
submission, submission revision, approval and approved/non-approved projection.
It deliberately does **not** extend/install PaymentCompletionClient or return
CompletionEvidence. PaymentMutationAuthority and MoneyMovementAuthority remain
separately denying. No partial evidence can approve/release/refund/withdraw funds.

Chat and Notification's `CandidateMembershipContextClient` require independently
verified worker/publisher bindings, exact assignment/revision and the selected
candidate field set (`eligible` plus participantAccountIds or recipientAccountIds).
They reject duplicates, foreign parties, ineligible or absent delegated accounts.
Valid subsets are allowed. The selected field sets are candidate compatibility
checks, **not accepted per-consumer grants**. Returned lists are context only.
They are not installed in ChatAuthority/Socket admission or RecipientInboxAuthority.

Reviews adds only `CandidateCompletionProjection`, strict Java 21 duplicate-key,
UTF-8, size, status, canonical-ID, integer-revision and exact-reference validation.
It creates no HTTP client or eligibility adapter while the essential model mapping
is missing. Existing review authority, private content, event disclosure, moderation
and reputation behavior are unchanged. Contract acceptance is never completion.

## Verification and limits

`node infrastructure/member3/contract-read-consumers.cjs` exercises the actual
candidate projections with synthetic transport/authority, deterministic signing
revocation and virtual deadline barriers, plus real loopback redirect rejection.
It does not exercise real Contract RSA/replay/session/owner receivers. No composed
cross-service acceptance or signed caller registration is claimed. The new focused
CI matrix runs each independently built Node consumer. Reviews tests run in its
existing Maven workflow.

`node infrastructure/member3/verify-slice4.cjs` is the Windows local fixture runner. Its focused --resume-payment-pg, --from-notification and --from-chat modes rerun affected work without repeating already-passed unchanged checks; they are not full-suite claims. It creates only owned, random-named
PostgreSQL/Redis/Kafka containers, isolated databases and random private test
credentials, runs builds/types/lint and service regressions, then attempts removal of those
owned fixtures; final absence must be independently confirmed after any cleanup failure. Logs in the system temporary directory redact the test password.
It never reads shared .env files, changes credentials or removes existing volumes.
Actual final results are recorded in the Member 3 progress/checklist and PR.

Default/omitted/production mode still installs no accepting composition. No DB
control/migration, outbox, Kafka consumer, financial dispatcher, push/email worker,
public Review feed, ML/private disclosure, production integration or real payment
is enabled. Real native-receiver negative/replay tests, live registration,
contract ratification/model extension and joint policy acceptance remain required
before a follow-up can install these clients as domain authority.
