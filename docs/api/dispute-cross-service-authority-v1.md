# Dispute cross-service authority v1

Status: PROPOSED - pending Members 2, 3 and 4 review and implementation.
Proposal revision: 1, 6 December 2026.
Author: Member 2. Reviewers: Member 3 (Payment/Notification), Member 4 (Dispute/infrastructure).
Tracking issue: #98.

This document proposes authority requirements for Dispute Payment coordination
and Notification recipient/disclosure resolution. It registers no service,
grants no permission and enables no business route, financial dispatch or
Notification delivery. Live integration remains disabled.

## 1. Evidence and implementation limits

| Reference | Inspected revision | Available foundation and limits |
| --- | --- | --- |
| [Dispute authorization](dispute-authorization-v1.md) | dd3332d9419b944e1dcb65d45a9a691510e31407 | Internal attempt/new-mutation/result boundary; accepting adapters are test doubles |
| [Dispute Payment proposal](dispute-payment-coordination-v1.md) | 0c2ff23dee2d5b652e62904ee501c63d91d6c666 | Hold-operation direction; live transport/authority pending |
| [Dispute events](../events/dispute-events-v1.md) | 8e5894c2030e3c9caee308f5d733bd73004f93f0 | Minimal event and recipient-resolution requirements; delivery pending |
| [PR #227](https://github.com/isuru6106/GigzLK/pull/227) | Merge 9bda612d20977489dcd45875ae4574f326745409 | Immutable accepted Contract context and application lookup |
| [PR #228](https://github.com/isuru6106/GigzLK/pull/228) | Merge 64bde651f3e59e0d68de51faa2bf6150b164d712 | Operations-only Marketplace session-check grant |
| [PR #229](https://github.com/isuru6106/GigzLK/pull/229) | Merge 2738e64189b5483975c690503133814fa1bab0ec | Operations assignment HTTP lookup, durable replay checks and required resource-scope policy |

The three PRs were verified merged. They do not grant Dispute, Payment or
Notification permission to call Auth or Contract. Operations' local identities
and audiences must not be copied as another service's identity or registration.

Auth has a Marketplace current-session check, not a completed Dispute-ready
Admin assurance interface. Payment session/assignment clients inspected in
`services/payment/src/payments/payment-access.clients.ts` report unavailable.
Payment's inspected hold persistence uses `holdActive`; it does not establish
independently owned Dispute holds. No general Dispute Notification recipient
resolver is established by the email-verification implementation.

These are inspected implementation limits, not acceptance of other services'
complete behavior. No tests for the new authority proposal are claimed.

## 2. Service identity and delegated authority

Each receiver must validate calling-service identity, exact intended audience,
registered signing key, assertion validity and replay state before operation
permission. A caller-supplied account, role, permission header or reference is
not authority. Register identities and least-privilege grants independently
for Auth, Contract, Dispute, Payment and recipient-resolution receivers.

Propose reuse of the existing assertion profile: fresh 30-second RS256
assertions, `typ: gigzlk-service-assertion+jwt`, registered `kid`, RSA keys of
at least 2048 bits and fresh 32-character lowercase hexadecimal `jti` per
attempt. Receiver maximum lifetime/clock allowance, replay storage, retention,
rotation and restore behavior require explicit agreement; this proposal does
not silently adopt an Operations grant or configure those receivers.

For user-initiated actions, additionally verify the delegated account, intended
user-token audience and current session/account state. Bind delegation to the
verified calling service, operation and resource using a reviewed mechanism.
A signed unexpired user token alone is not current revocation validation.
Session-check success establishes identity/current session state at lookup
time; the receiving domain still decides action permission.

Background work must use separately approved service authority bound to durable
work and its original business context. An initiating user's earlier session
must not become indefinite authorization. Do not persist raw access tokens or
private credentials in reconciliation records. Whether work may continue after
initiator revocation, and what renewed authority is required, remain decisions.
Until decided, missing required authority prevents execution.

## 3. Binding and separate operation permissions

Resolve required associations from their authoritative owners, rather than
trusting a request to establish them. The reviewed action binding includes:

- Calling service and delegated principal, or approved background-work authority.
- Action and stable caller-scoped operation ID.
- Assignment ID, contract ID, assignment revision and accepted contract revision.
- Payment ID, dispute ID, applicable decision ID and specific hold reference.
- Authority validity/revision and policy version where the final mechanism requires them.

`revision` and `acceptedContractRevision` remain distinct even when both are 1.
The current immutable acceptance snapshot cannot establish current cancellation
or reassignment eligibility. `CONTRACT_ACCEPTED` proves acceptance only, not
funding, work readiness, financial authority or permission for all participants.

The following capability names describe proposed separate grants, not configured
permission constants or approved routes:

| Capability | Required authorization and result boundary |
| --- | --- |
| PLACE_DISPUTE_HOLD | Reviewed authority for this dispute, assignment/contract and payment; Payment decides eligibility and creates/reuses this operation's own hold |
| REMOVE_DISPUTE_HOLD | Reviewed removal authority for this exact Payment-issued hold and owner; unrelated holds remain intact |
| LOOKUP_DISPUTE_PAYMENT_OPERATION | Current access to the original caller scope and operation; separately authorize disclosure of the actual outcome |
| RESOLVE_DISPUTE_NOTIFICATION | Current authority for the exact event/case, permitted recipient scope, channel, template and minimum disclosed fields |

No grant implies another. Hold removal does not authorize release or refund.
Dispute closure/withdrawal does not itself remove a hold. Payment owns financial
eligibility and serializes hold/release conflicts; a hold after committed release
must not claim that funds were frozen retroactively. Refund/release require
separate reviewed action contracts.

## 4. Attempts, retries, lookups and disclosure

For each attempt, authenticate and authorize current operation/resource access
before business or idempotency persistence is exposed. Derive stable caller scope
from verified identity. Its namespace must distinguish services and, where
delegated, account issuer/realm and principal class. Token values, `jti`, session
IDs and correlation IDs must not accidentally create new retry identities.

For a submission, the proposed sequence is:

1. Authorize current attempt access and bind the verified caller.
2. Acquire the receiving domain's scoped idempotency/concurrency controls.
3. Look up the original operation and compare its immutable business binding.
4. Recover an identical saved operation without applying another mutation, or
   reject conflicting reuse. Only if no result exists, validate current
   new-mutation permission and applicable lifecycle prerequisites.
5. Commit operation state and domain effects atomically where required.
6. Authorize current disclosure of the actual result before returning it.

An authorized saved-result retry need not satisfy the original pre-transition
lifecycle state. It still needs current attempt and disclosure authorization.
A new key requires current new-mutation permission. Renewed assertions or
reviewed renewed authority may accompany recovery without changing the immutable
business operation; the exact authority-renewal representation remains open.

Lookups require their own current permission and outcome disclosure checks,
including the absent outcome where existence is protected. An operation ID is
neither a credential nor permission to inspect another caller's work.

**A missing, undisclosable, denied, unavailable or timed-out lookup never grants
permission to create a replacement operation.** In-flight work may still commit.
Keep the original operation ID, business binding and uncertainty; reconcile
through the reviewed lookup/recovery path. Retry exhaustion is not rejection.
Do not issue an automatic inverse action to compensate for uncertainty.

Post-commit disclosure denial or failure does not roll back a committed action.
It must not be presented as proof that the action failed. Deduplication retention,
lookup consistency/in-flight visibility, concealment and recovery after retention
expiry require agreement before enabling dispatch.

## 5. Freshness, revocation and concurrent changes

New mutations must revalidate required current service/user authority, binding,
permissions and lifecycle after relevant lock waits. Reject expired/revoked proof,
changed binding and unavailable required context. Use bounded dependency calls;
exact freshness limits and timeouts remain unagreed.

The Dispute start-review boundary rechecks after specific advisory/case-row lock
waits. Its synthetic tests do not establish atomic external authorization through
commit. A permission may change after the callback or during another wait.

Fresh session/assignment lookups, revision comparisons and a final read alone
do not close that race. Members 2/3/4 must choose and verify a coordination model,
its linearization point and behavior for revocation/permission/lifecycle changes
before, during and after execution. No fence or authorization lease is claimed
implemented here. Post-commit disclosure checks cannot repair an unauthorized
mutation caused by stale authorization.

## 6. Admin and MFA

Require separately verified Admin identity, current Admin session/account status,
explicit action/resource permission and policy-required MFA assurance. Marketplace
authentication or assignment membership must not establish Admin authority.

The Admin token audience, assurance vocabulary, recent-authentication/MFA lifetime,
step-up mechanism, policy exceptions and trusted live adapter remain open.
Do not claim an MFA requirement is met from a caller-supplied flag or generic role.
Missing/unavailable required Admin or MFA state prevents the sensitive action.

## 7. Notification recipient and disclosure resolution

An authenticated minimal event is a committed historical fact, not current access
to case content, contacts or a financial execution instruction. Notification must
use a separately authorized resolver; it must not query another service's tables
or reuse the email-verification endpoint for dispute messages.

The resolver must independently bind the event identity/type/version and case
to current context, then determine eligible recipients, allowed channel/contact,
approved template/version and minimum permitted fields. A request-supplied
recipient list, address or template field cannot establish disclosure permission.
Contact authority and preferences must come from their owners. Exact resolver
ownership, request/response, service identity and resource scope remain open.

Recheck required disclosure before durable notification creation and delivery.
If delayed work outlives its context, resolve again under the agreed freshness
policy. Suppress/adapt obsolete response requests and deny withdrawn disclosure.
An unavailable resolver must hold/retry, not invent recipients or return a
successful empty resolution. An authoritative no-recipient/suppression outcome
must be distinguishable from unavailable state.

Persist deduplication and durable work using stable event/delivery identities.
Authorization refresh must not create another logical notification. Provider
acceptance, uncertain delivery, replay and retention require reviewed recovery;
do not blindly resend. Delivery-time permission withdrawal still has a race with
the external provider send; its boundary and mitigation must be agreed explicitly.

## 8. Safe failures

Keep invalid service proof, service permission denial, invalid user session,
domain permission denial, MFA requirements and unavailable dependencies distinct.
A dependency's service-authentication failure must not be reported as wrong user
credentials or an invalid user session. HTTP codes, concealment and error envelopes
for these new receivers remain subject to their transport contracts.

Propose `Cache-Control: no-store` for authority, operation and recipient responses,
including errors. Never return raw credentials, private keys, internal errors,
unapproved contacts or restricted case fields. Log only reviewed minimal metadata.
Unavailable state never becomes permission, a definitive missing-resource result
or proof that an uncertain financial operation did not execute.

## 9. Review decisions and verification gates

| Decision/work | Proposed responsible reviewers |
| --- | --- |
| Exact service identities/audiences, public-key registration, grants, rotation and replay restore/retention | Members 2/4 with each receiver owner |
| Delegation proof, stable principal namespace and background-work authority after initiator revocation | Members 2/3/4 |
| Assignment/contract lifecycle, binding and resource scope; cancellation/reassignment effects | Members 2/3/4 |
| Per-action policy, Admin permission and MFA assurance/freshness | Members 2/3/4 |
| Independent hold records, immutable operation persistence, lookup visibility/concealment and reconciliation retention | Member 3 with Member 4 |
| Commit-time authorization coordination, dependency limits and revocation race semantics | Members 2/3/4 |
| Recipient resolver ownership, contacts, templates, suppression and send-time disclosure race | Members 2/3/4; Member 1 reviews user-facing content |

Before enabling the affected route/worker, verify real identity/session/replay
storage, wrong audiences and denied grants, cross-resource bindings, concurrent
retries, conflicting keys, lost committed responses, hidden/missing lookups,
permission changes during waits and execution, MFA denial/unavailability,
hold/release commit orders, removal without clearing other holds, recipient
withdrawal/obsolete events, and duplicate/uncertain notification recovery.

Tests using doubles must be labelled; isolated successes do not establish joint
live verification. Each receiving owner must implement/review its adapter and
agree the remaining policy before enabling its integration. Business routes,
financial dispatch and Notification delivery remain disabled by this proposal.
