# Member 1 Learning read business binding V1

Baseline `5b70f96` includes #366, #367 and #368. This is the BFF slice only; no
production activation, signing keys, grants or database provisioning is included.

The existing catch-all handler serves exactly these newly bound operations:

| Browser/native GET path | Operation | Independent actions |
| --- | --- | --- |
| `/api/v1/learning/courses/:courseId` | `learning.course` | READ and DISCLOSE |
| `/api/v1/learning/courses/:courseId/progress` | `learning.progress` | READ_PROGRESS and DISCLOSE |

No list, lesson, badge or mutation transport is enabled by this binding. Existing
`DomainSummary` projections in `packages/bff/owner-contracts.ts` are unchanged:
course title/lesson count and progress acknowledgement count/evidence only. Lesson
bodies, learner identity, raw acknowledgements and extra upstream fields stay out
of browser responses. Native progress DTOs may already omit learner identity;
when an identity field is present it must match the captured learner before
projection. Identity is authorized through delegation/custody, not response fields.

## Explicit host options

`LocalHostOptions.learning` in `apps/marketplace/server/auth/local-host-contract.ts`
accepts the server-only `LearningReadOptions` exported by
`apps/marketplace/server/upstreams/learning-read-business.ts`:

- `upstream`: existing `UpstreamConfiguration`; HTTPS with normal certificate
  verification, or explicitly approved disposable literal-loopback HTTP. No URL,
  timeout, capacity, keys or accepting authority are inferred from environment.
- `registration`: id/version, BFF issuer/subject, distinct Learning `audience`,
  Auth `authAudience`, callerScope and independently pinned Learning restoreEpoch.
  Issuer/Auth audience must match the existing BFF host. Use #368's reviewed
  registration; application audience stays Marketplace, not either service audience.
- `credentialTimeoutMs`: explicitly configured 1..3000, further bounded by the
  coordinator's remaining budget and captured expiry.
- `authority.issue(ticket, serverAccessToken, budget)`: independently authorize the
  exact read and disclosure, retain the original invocation/grant association, and
  return `{evidence: {ticket, delegationId, delegationVersion}, credentials}`.
  Credentials use the existing `ServiceCredentials` contract; no new browser
  header, JWT extension or accepting delegation wire is introduced here.
- `authority.assertCurrent()` and `requireCurrent(evidence, action)`: synchronous,
  independently current registration/delegation/learner/session/action/restore
  checks. Missing, stale, revoked or asynchronous authority fails closed.

The ticket freezes a fresh 32-hex invocation ID, exact GET/path/course/actions,
registration, original BFF operation/association and authenticated context/epoch,
Auth-verified learner/session, expiries and <=30s deadline. The issuer must bind
the verified invocation proof/replay and retained grant to those exact fields.
The returned association must echo that ticket unchanged; identifiers or echo
equality alone are not authorization. Never persist/log the access token in
reconciliation records; resolve its encrypted custody privately where needed.

This port is the M1-side handoff to #368's mandatory trusted `LearningReadAdmission`.
The operator's reviewed bridge must verify the BFF proof, consume replay durably,
resolve server-owned credentials, and map the captured association into the exact
`LearningReadDelegation`. Service authentication alone grants no Learning action.
This change does not fabricate that verifier, wire format or provisioner.

## Invocation and failure behavior

`createLocalAcceptingBffHost` constructs a shared `createLearningReadBinding` once
and overlays it on each existing `business()` invocation through
`bindLearningReadBusiness`. Transport circuits/capacity are shared; learner and
delegation state are per invocation. Other domain operations retain the base
business ports. An omitted Learning binding leaves these reads unavailable.

Learner/session identity comes only from confirmed encrypted BFF custody and
current native Auth checks. Browser bearer/actor/role headers and learner query
overrides cannot select identity. Custody is rechecked before and after credential
issuance and after the upstream response. Separate action/DISCLOSE checks run
before dispatch, before projection and immediately before browser disclosure.
These checks do not claim atomic fencing of external revocation through disclosure;
the independently current local policy/freshness fence remains mandatory.

Issuer capacity is bounded separately by the configured upstream maxInFlight and
retained until underlying issuance settles, even after caller timeout. HTTP uses
the existing shared bounded client/circuit and remaining-budget checks. Account
for both stages and replicas when measuring aggregate capacity. There are no
automatic retries or anonymous/empty-success fallbacks.

Local Auth/custody and upstream session failures map to `503 AUTH_UNAVAILABLE` /
`recovery: PENDING`, without clearing custody or claiming new sign-in authority.
Unprovisioned/unavailable Learning remains 503. Publication/enrolment/resource
denials remain Learning-owned; no permissions are inferred from session facts.
Progress against unprovisioned SELECT-only locking fails closed. #367's migration
files being merged does not apply them: deployment/role provisioning and #368's
receiving registration/admission/freshness bridge remain independently reviewed.

## Evidence

The extended `local-host.integration.ts` uses real PostgreSQL, direct restricted
BFF LOGIN, encrypted custody, cookie receipt confirmation and the actual catch-all
handler/business graph. Its Learning HTTP, independent grants and native Auth
receivers are explicit fixtures, not complete live cross-service activation.
Tests cover safe projection, two learners, forged selectors, revoked/absent
authority, unavailable/unprovisioned responses and final disclosure revocation.
Focused unit tests additionally cover concurrent associations, bounded credential
issuance and retained timeout capacity. Native #368 authority tests run separately.

No changes to Crew dispatch, ML readiness, Chat redaction relay, Marketplace
metadata readiness, gateway allowlists or production defaults are included.

Local verification: 301 BFF tests (11 focused Learning tests); 35 PostgreSQL/BFF
integration tests; 16 separate native Learning authority tests; four affected
desktop/mobile browser tests. Marketplace typecheck, lint, production build and
whitespace checks passed. The fixture owner pool pins its schema on every bounded
connection and primes both connections before permit-sensitive work; runtime
roles, grants and transaction/permit limits are unchanged.
