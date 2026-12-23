# Member 2 Step 3: Job/Worker boundary contract and Learning readiness

Baseline: origin/main `69271ec` (merged #365-#373), 23 December 2026. This is the first bounded Step 3 PR: tighten the existing Job/Worker eligibility client. It does not complete Crew assignment handoff or approve any live activation.

## Job/Worker eligibility contract

Native endpoint: POST `/internal/v1/users/eligibility`; service-only. The existing [User receiver](../../services/user/src/user-service-authority.ts) verifies trusted issuer/subject/audience/kid/signature and durably consumes assertion replay. Missing, spoofed, wrong-audience and replayed proofs deny. Browser role/actor headers are not registration.

Exact request: `{accountId: UUID, kind: "PUBLISHER" | "WORKER"}`. The account comes from verified Marketplace principal, never application/request body identity. Exact successful response: `{accountId: UUID, kind, eligible: boolean, revision: integer | null}`. Revision is 1..2147483647 when present; eligible=true requires a revision. Absent profiles return eligible=false/revision=null. Withdrawn profiles return eligible=false with their retained revision. This is a current profile fact, not an assignment, resource or consent grant.

| Marketplace operation | Required profile fact | Independent checks retained |
| --- | --- | --- |
| PUBLISH_JOB, REVIEW_APPLICATIONS | Exact account, ACTIVE PUBLISHER | Current Auth session, action permission, persisted job publisher/expected revision |
| SUBMIT_APPLICATION | Exact account, ACTIVE WORKER | Current Auth session, action permission, exact OPEN job, existing application rules |
| READ_OWN_JOBS, READ_APPLICATIONS, WITHDRAW_APPLICATION | No new active-profile requirement for retained history | Current Auth and existing persisted owner/applicant/participant checks still mandatory |
| Crew/assignment or unknown operation | No mapping; deny | No inherited User/Operations/Marketplace grant |

[Eligibility client](../../services/marketplace/src/user-profile-write-authority.ts) now accepts only the exact response fields and exact requested account/kind, JSON + no-store + identity encoding and bounded 8192-byte body. Extra role/job/assignment fields, duplicates, mismatches and invalid revisions are unavailable, not authority. The existing 3000ms overall deadline now also bounds an assertion provider that ignores abort: late results cannot dispatch HTTP and late errors are handled. No retry, grant inference, runtime registration or new configuration is added.

Errors: authoritative eligible=false -> 403 PROFILE_INELIGIBLE; missing/invalid/unavailable User authority or malformed response -> 503 USER_UNAVAILABLE (including downstream service 401/403; never claim invalid user credentials). AuthSessionWriteAuthority remains the separate current-session check: invalid user session -> 401 SESSION_INVALID; unavailable service state -> 503 AUTH_UNAVAILABLE. The client is not an Auth verifier. Profile facts are point-in-time and do not promise immediate revocation through database COMMIT. Stronger mutation coordination is a separate reviewed change; this PR makes no such claim.

Existing Job/Application controller DTOs, visibility, pagination, revisions and no-store behavior remain as documented in [Frontend API Guide](../FRONTEND_API_GUIDE.md) and [Marketplace controller](../../services/marketplace/src/marketplace-http.module.ts). Cross-user/job concealment and role tests remain [application detail](../../services/marketplace/test/application-detail.cjs), [Marketplace PostgreSQL](../../services/marketplace/test/marketplace.cjs) and [real eligibility integration](../../services/marketplace/test/user-profile-integration.cjs).

## Crew dispatch boundary: inspected, unchanged

[Crew AssignmentTransport](../../services/crew-dispatch/src/assignments.ts) is still a default-denying internal candidate; no live HTTP submission/lookup contract is selected. ACCEPTED_PENDING_ASSIGNMENT is worker invitation consent, not a Contract assignment. Crew owns staffing/reservations/coordination; Marketplace Application/Contract retain authoritative acceptance and assignment creation.

The original immutable work binds callerScope/operationId/requestId/invitationId/requesterId/workerId/roleId/shiftId/shiftRevision. Missing or mismatched outcome stays UNKNOWN; a possibly submitted operation reconciles its original identity rather than resubmitting. Crew string shift/assignment revisions are not implicitly coerced to Contract integer revisions. No Crew action, service registration, worker consent, assignment store or default is changed.

Remaining decision: Members 2/4 must review the actual offer/acceptance/assignment handoff schema, revision mapping, independently authenticated caller/resource grants, consent and durable outcome authority before replacing the denied transport. [Candidate cross-service contract](../contracts/reviewed-non-prod-cross-service-v1.md) and [historical gap inventory](member2-slice4-cross-service-contracts-v1.md) are proposals, not live approval.

## Learning readiness: inspected, no core/BFF edits

Merged [Member 1 binding](../deployment/member1-learning-read-vertical-v1.md) and [Member 2 admission contract](member2-learning-read-authority-v1.md) align at these extension points:

- BFF LearningReadOptions.authority.issue returns the immutable ticket/delegation association. A reviewed receiving bridge must independently verify trusted invocation proof, durable replay and encrypted server custody, then map to LearningReadAdmission.admit. Equality, request identifiers, session facts or service identity alone are insufficient.
- Pin registration id/version, caller issuer/subject, Learning service audience separately from Auth service and marketplace user audiences, callerScope, restoreEpoch, exact GET/path/course, learner/session, READ or READ_PROGRESS plus DISCLOSE, original expiry and <=30s deadline. Credentials remain server-only.
- Learning authenticate finishes authoritative Auth preflight before SQL locks. requireCurrent/assertCurrent are synchronous local protected freshness/revocation/restore checks; no remote IO or stale positive fallback inside lock callbacks. A <=30s invocation is not a revocation grace period. Missing/async/stale/unavailable authority denies.
- Member 4 must supply/review the independent local fence/restore source and deployment ownership; restored application state cannot self-authorize. Member 1 supplies reviewed custody/issuance; Member 2 reviews Auth receiver registration and exact mapping. These owners and numeric budgets need formal acceptance; no default provider or new wire encoding is invented here.
- [005_read_locks.sql](../../services/learning/migrations/005_read_locks.sql), [read-lock audit](../../services/learning/src/read-locks.ts), direct restricted runtime and separate no-login owner remain unchanged. Merged migrations do not mean deployed privileges. No UPDATE grant, permissive definer exemption, synthetic authority acceptance or activation.

The [nine local LOGIN role packet](../deployment/member4-local-role-packet-v1.md) and [provisioning SQL](../../infrastructure/postgres/local-e2e-login-roles.sql) remain byte-identical. No role/operator assignment or Learning membership in those roles is added. Production/unconfigured defaults, ML DOMAIN_ATTACHMENT_READY=False, CHAT_REDACTION_RELAY_ENABLED=false and Marketplace metadata controls are unchanged. Phase 4 infrastructure, PayHere, Notifications and Chat workstreams are untouched.

## Verification

Passed on disposable PostgreSQL 17: Marketplace 102 unit/HTTP/PostgreSQL tests (including 12 focused eligibility/schema/deadline tests), Marketplace runtime 9, User 3 and User runtime 9, plus 1 real User/Marketplace native eligibility integration. Marketplace/User builds and typechecks, repository-standard core-spine lint, both changed CJS syntax checks, 18 new documentation links and whitespace checks passed. Production dependency audits: Marketplace 0 vulnerabilities, User 0; manifests/lockfiles unchanged.

The native eligibility fixture now uses a generated isolated schema and drops it after the run; it does not provision production roles. Local runner setup initially omitted the runtime-specific database URLs and reused a User schema; corrected disposable configuration/isolation passed. No fixture bypass or skipped affected test is reported as success.

Focused schema/deadline and native tests cover account/kind separation, withdrawal, service proof/replay/audience denial and no Crew permission reuse. Existing Marketplace PostgreSQL/HTTP tests cover cross-user/job denial. Learning bindings above were source-reviewed only; synthetic fixtures and earlier merged test results are not new live end-to-end evidence. Hosted status belongs to the exact published PR revision, not this local verification.
