# Member 2: Learning Auth registration and cross-service boundary review

Evidence baseline: `origin/main` **1024327**, including #403, #404 and #405.
Scope: registration example and native negative-path verification; source-only
review of Payment, Inbox and Reviews. **No runtime/production activation approval.**
Crew snapshot/lifecycle/delegation/consent and receiver policies remain unapproved,
as confirmed by the requester. No new accepting Crew implementation is selected.

## Learning: reuse implemented Auth integration

| Boundary | Exact implementation / remaining obligation |
| --- | --- |
| Caller registration | [InternalAuthHttpService](../../services/auth/src/service-auth/internal-auth-http.service.ts) already grants `AUTH_LEARNING_SERVICE_ISSUER` only the exact session-check POST and rejects overlap with BFF/other service slots. The new [public-key template](../../services/auth/config/examples/learning-assertion-keys.template.json) uses issuer=subject `urn:gigzlk:local:service:learning`, receiving audience `urn:gigzlk:local:auth`; operator provisioning is still required. |
| Delegated session | [Native session state](../../services/auth/src/sessions/marketplace-session-state.service.ts) checks account/session, expiry, revocation, verified email and authentication time. The delegated audience is `marketplace`, not the service assertion audience. [Learning client](../../services/learning/src/auth-session-client.ts) enforces bounded signing/HTTP, strict facts and current local registration before dispatch/return. |
| Replay and lock wait | [Admission](../../services/auth/src/service-auth/assertion-admission.service.ts) consumes durable assertion replay before executing session validation. New native tests hold the actual replay-table lock, revoke the persisted session, release the lock and require `401 SESSION_INVALID`; a separate test withdraws the local Learning registration during that wait and requires `503 AUTH_UNAVAILABLE` without returning active facts. |
| Actions and disclosure | [Read authority](../../services/learning/src/auth-read-authority.ts) and [delegation bridge](../../services/learning/src/delegation-bridge.ts) remain independently authorized. Session validity grants none of `READ`, `READ_PROGRESS`, `DISCLOSE`. Locked checks need current local state and no network I/O. A later revocation cannot retract already disclosed bytes; no atomic cross-service commit-time guarantee is claimed. |
| Evidence limits | [Native integration](../../services/learning/test/integration/auth-native.cjs) uses real Auth, replay/session persistence and a restricted Learning LOGIN/read-lock bridge. Auth DB access is the isolated test owner; invocation/delegation/custody/current-registration controls are fixtures. This is not joint production provisioning, a deployed revocation feed, or protected restore evidence. |
| Keys and freshness | Auth snapshots registered keys at construction; no file hot-reload is claimed. Member 2 owns receiver configuration/session facts, Member 1 owns trusted BFF custody/delegation, Member 4 owns Learning resource policy, durable replay and independent freshness/restore/provisioning. Revocation delivery/fence semantics and all accepting host registrations need joint verification before activation. |

The integration renders the checked-in template with generated disposable public
keys, exercises unknown key/kid rejection before replay consumption, and preserves
the existing negative tests for forged browser headers, cross-learner binding,
service/user audience separation, replay, denied actions, expiry and unavailability.
No new grant protocol, service route, resource permission or active key is added.

## Cross-service review disposition

| Service | Member 2 design support | Exact remaining gate / owner |
| --- | --- | --- |
| PayHere | Support the caller/resource/current-authority requirements in [#404 proposal](../deployment/member3-payhere-sandbox-authority-and-ingress-v1.md): pin service/actor and original operation to exact synthetic Payment/attempt/merchant/configuration; check after waits and before mutation/disclosure. Callback trust is separate from browser sessions and financial permissions. [Collection service](../../services/payment/src/payhere/collection.service.ts) has operation/payment-lock and record/disclosure authority checkpoints; [authority](../../services/payment/src/payhere/collection.ports.ts) still denies. | **No accepting implementation sign-off:** Member 3 supplies reviewed current authority/host wiring and negative-path evidence; Member 4 owns provisioning and notify-only ingress review. Native user-session validity alone cannot authorize checkout, reconciliation or callbacks. No tunnel, credentials or funds flow approved. |
| Recipient Inbox | [pinInbox/service](../../services/notification/src/recipient-inbox.ts) captures verified service/account, re-verifies around action checks, scopes reads to recipient and checks again after operation/item lock waits and before disclosure. Recovery stays bound to the original recipient/operation. Support these existing restrictions; never infer recipients/resource rights from Auth success or browser headers. | `RecipientInboxAuthority.admit` remains denied. Member 3 must supply receiver action/resource/recipient provenance and current session/registration adapter; Member 2 reviews its exact identities/audiences; Member 4 supplies separately accepted broker/TLS/ACL/replay/capacity configuration. No Inbox runtime grant is issued here. |
| Reviews identity/records | [Submission authority](../../services/reviews/src/main/java/lk/gigzlk/reviews/ReviewSubmissionAuthority.java) denies by default. [Submission service](../../services/reviews/src/main/java/lk/gigzlk/reviews/ReviewSubmissionService.java) pins service/account and exact policy/completion binding, checks after both advisory waits and before return; [projection](../../services/reviews/src/main/java/lk/gigzlk/reviews/PrivateReviewProjection.java) rechecks current actor/policy after waits and before disclosure. Support retaining those checks and concealed denial while authority is absent. | No reviewer/reviewee relationship, Admin exception, accepting service registration or ML source authority is invented. Member 3 owns review eligibility/evidence/disclosure; Member 2 still needs exact trusted issuer/subject/audience/action/resource schemas to review an accepting adapter. |
| Review sentiment | [Member 3 proposal](member3-review-sentiment-disclosure-v1.md) and [Member 4 review](member4-review-sentiment-ml-review-v1.md) require exact owner/review/revision/purpose/payload approval, current `PRIVATE_ML_APPROVED`, local post-wait checks, and concealment. Hidden/deleted evidence can authorize purge only. A visibility label, session or profile fact is never consent. | **CHANGES/DECISIONS REQUIRED before accepting disclosure:** Member 3 must identify source owner and approval issuer/evidence; Members 2/3/4 must ratify exact receiver scopes, freshness/revocation and concealment/status mapping, redacted payload and retention/purge/restore protocol. No existing projection permission is reusable as ML disclosure authority. |

This is Member 2's scoped boundary assessment of merged code/proposals, not a
claim that Payment/Inbox/Reviews backend suites were rerun or that every service
implementation has been accepted. Newer unmerged branches are not evidence here.

## Crew and delivery boundaries

The [Crew schema design](member2-marketplace-shift-crew-receiver-schema-v1.md)
remains proposal-only: active migration plans still exclude its SQL; no shift
snapshot business fields, lifecycle transitions, consent/delegation proof or
accepting receiver grants are chosen here. `CrewOwnerSource` continues to deny by
default; `AssignmentTransport.submit/lookup` remains unavailable. Negative lookup
never authorizes a replacement; uncertain original operations must be retained.
Storage budgets, historical-disclosure authority, retention/release, independent
restore fencing and rollout privileges remain required in the dedicated review.

Unchanged: `DOMAIN_ATTACHMENT_READY=False`, `CHAT_REDACTION_RELAY_ENABLED=false`,
Learning `005_read_locks.sql`, all nine-role defaults, production defaults and
other members' runtime code. Next accepting steps require owner-supplied bindings,
restricted-role joint verification and explicit activation authorization.

## Verification of this increment

- Auth: 70 unit suites / **975 tests**, 10 HTTP suites / **95 tests** passed;
  build, TypeScript no-emit and scoped existing service-auth/HTTP-test TypeScript
  ESLint checks passed (no `--fix`). No Auth runtime code changed.
- Learning: build, typecheck, configured lint and **162 tests** passed with a fresh
  PostgreSQL 17 database; **13 native Auth/Learning checks** passed after applying
  actual Auth migrations. The new lock-wait tests observe PostgreSQL blockers,
  not sleep-only ordering. Test resources/roles/schema are fixture-owned.
- Registration JSON, changed CJS syntax, relative documentation links and
  `git diff --check` passed. The disposable container was removed by verified
  ownership after testing. No production service was started or enabled.
- Payment/Notification/Reviews: static source review only; their backend suites
  were not rerun and no runtime or deployment approval is recorded here.
