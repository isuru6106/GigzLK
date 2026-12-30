# Phase 2 batch ratification ledger v1

Status: **DESIGN / OWNERSHIP POSITIONS ONLY — NO RUNTIME ACTIVATION APPROVAL**.
Recorded December 30, 2026, against `origin/main`
`031b701f62033d82fddba48ff3dab1bb20d1be37` (after #400).
This ledger records the reported individual member positions below. A member's
design approval, another member's scoped non-objection, and a proposed approval
owner are distinct; none constitutes blanket team sign-off, provisioning approval,
accepting authority, deployment approval or permission to unlock a gate.

## Crew–Job mapping (PR #392 / #400)

See the [mapping decision record](../api/member2-member4-crew-job-contract-mapping-v1.md).

| Item | Member 2 position | Member 1 position | Implementation / receiving boundary |
| --- | --- | --- | --- |
| Shift owner | Design approved: Marketplace owns a new `marketplace_shift` linked to its Job; lookup `GET /internal/v1/marketplace/shifts/:shiftId` | No BFF objection; neither BFF nor `work_schedule` supplies shift authority | Table/lookup remain unimplemented. Operations retains schedule execution; no implicit schedule-to-shift conversion |
| Durable association | Design direction approved: dedicated immutable association written by the Member 2 owner-authorized flow | Design direction agreed; browser/BFF/Crew must not write the mapping | Schema, creation authority, consent/lifecycle and durable original-operation association still require review/implementation; local FKs where possible |
| Revision references | Exact format approved as design: `gzs1.` (Marketplace), `gza1.` and `gzc1.` (Contract), each followed by canonical unpadded base64url encoding of an independently generated 32-byte random value (43-character suffix) | Opaque equality-reference principle approved; no BFF objection to the format. Earlier `v1.<owner>.<opaque-id-or-sig>` was illustrative only | No token issuer/persistence installed. Exact immutable record/snapshot/native-version owner binding and authenticated/authorized lookup required; references are not credentials, permissions or revocation leases |
| Crew caller / errors | Local-review issuer and subject `urn:gigzlk:local:service:crew-dispatch` remain proposed; verified native user invalidity maps to `401 SESSION_INVALID`, service-proof/unclassified upstream 401 to sanitized 503 | Scoped 401/503 boundary agreement; no broader receiver/activation approval recorded | Auth session-check-only registration is separate from Contract registration. Contract receiver-specific method/path/resource permissions remain `[OPEN]` pending receiving schema and durable operation association |

Member 4 has no transport/provisioning/activation approval recorded by this ledger.
`CrewOwnerSource` remains a read-only, default-denying validator; denied
`AssignmentTransport.submit/lookup` remains denied. Crew-local action names and
membership lookup permissions do not grant Contract dispatch authority. Each
receiver must independently validate audience, public keys and permitted actions.
Current eligibility, historical disclosure and independent restore fencing remain
separate checks; numeric native versions must not be coerced into opaque tokens.

## Learning live authority ownership

This is the recorded division of responsibility, **not acceptance of live adapters**.

| Member | Owned integration / review responsibility | What still needs evidence and approval |
| --- | --- | --- |
| Member 1 | BFF original invocation/delegation, encrypted custody, local denial after logout/fencing | Exact operation/account/session/custody binding, durable receipt/replay coordination and immediate local denial; profile facts/cookies alone grant no Learning resource permission |
| Member 2 | Auth caller registration, authoritative session validation and revocation | Reviewed issuer/audience/key/session-check scope and current session evidence; session validity is not READ/READ_PROGRESS/DISCLOSE authority |
| Member 4 | Learning resource authorization, durable replay, independent freshness/restore integration and provisioning | Current learner/course/action and disclosure checks, independently protected rollback-resistant control source, least-privilege provisioning and joint failure/recovery tests |

Member 1 implementation candidate:
[`learning-invocation.ts`](../../apps/marketplace/server/auth/learning-invocation.ts)
coordinates reserve-before-issuance and association-before-credential-release;
`LocalBffCustody` retains exact non-secret invocation/account/session/binding
receipts alongside the existing encrypted custody and confirmed cookie receipts.
The explicit [receipt DDL](../../apps/marketplace/server/auth/learning-invocation.sql)
is not loaded by normal startup or migration scripts. Missing table/privileges
deny Learning. No runtime grants or accepting defaults are installed.
Logout creates an immediate negative local fence and durably disables/deletes
custody; held Learning reads and server-only custody resolution recheck it.
See the [Member 1 handoff](../api/member1-learning-invocation-custody-v1.md) for
uncertain outcomes, restricted-LOGIN test boundaries and remaining owner approvals.
This is implementation evidence for review, not acceptance of live authority.

Member 1/2/4 must accept the composed boundaries and explicit activation separately.
Existing [Learning read authority](../api/member2-learning-read-authority-v1.md),
[read host/provisioning](member4-learning-read-host-v1.md) and
[restore-fence drill](member4-learning-restore-fence-drill-v1.md) are foundations.
The restore drill's authority/control providers are fixtures; application backups
cannot approve themselves. Passing it supplies no live provider or restore authority.

## Member 3 tracks: status and proposed approval owners

The ownership assignments in this section are **proposed approval ownership**;
no Member 3/2/4 live acceptance is inferred from implementation or fixture tests.

| Track | Current status / blocker | Proposed approval ownership |
| --- | --- | --- |
| PayHere sandbox | Reviewed code/fixture foundation; external sandbox merchant credentials and merchant/domain/callback interoperability evidence pending. No real-money or live payout acceptance | Member 3: payment/provider implementation and reconciliation; Member 2: Auth/caller boundary review; Member 4: TLS, secret isolation, ingress and operational acceptance; designated merchant owner: external credentials/provider evidence |
| `RecipientInboxAuthority` | Existing default `admit` rejects `INBOX_AUTHORITY_UNAVAILABLE`; business-event/inbox acceptance is not supplied by mail delivery fixtures | Member 3: implementation and recipient isolation; Member 2: Auth/session/caller review; each producer event owner: event schema, recipient/resource provenance and revocation agreement; Member 4: broker/TLS/ACL, durable acknowledgement/replay/capacity and operational acceptance |
| Review sentiment | Source/purpose/disclosure and live ML attachment acceptance remain pending. `PRIVATE_ML_APPROVED` is mandatory; hide/delete must purge derived artifacts and prevent stale replay from restoring them | Member 3: authoritative review source, visibility and withdrawal signals; Member 4: ML purpose/field allowlist, purge/replay and processing safety; Member 2: Auth/caller/permission review |

Source references: [PayHere boundary](../../services/payment/PAYHERE.md),
[Notification delivery boundary](../api/member3-notification-boundary-v1.md),
[`RecipientInboxAuthority`](../../services/notification/src/recipient-inbox.ts),
[Reviews runtime boundary](../../services/reviews/src/main/java/lk/gigzlk/reviews/ReviewsRuntimeBoundary.java),
[ML review-purpose check](../../ml-service/app/event_consumers/processing.py) and
[withdrawal/tombstone persistence](../../ml-service/app/event_consumers/postgres.py).
The existing ML [offline preflight](member4-ml-attachment-preflight-v1.md) is inventory
and negative-boundary evidence only, not representative quality or live acceptance.
Broker approval cannot substitute for producer/resource authority, and consent to
one ML purpose cannot authorize another purpose or public disclosure.

## Gate unlock rule

**Phase 4 E2E alone cannot unlock any gate.** All of the following are required
for a separately scoped activation proposal; this ledger marks none complete:

- [ ] Implement and review exact contracts, current authority, durable identity/replay,
  timeout/uncertainty, withdrawal and restore fencing without accepting fallbacks.
- [ ] Provision reviewed keys, secrets, restricted runtime roles, receiver/producer
  registrations and independent control sources; perform migration/recovery review.
- [ ] Obtain the required source, receiving-service, Auth, custody, ML/privacy and
  platform approvals from the identified owners; resolve `[OPEN]` receiver scopes.
- [ ] Run joint native happy/negative/recovery tests and collect external provider
  evidence where required. Fixtures, synthetic benchmarks and E2E success alone
  are not policy/operational approval.
- [ ] Obtain **explicit activation authorization** for the named gate, environment,
  scope and rollout, including monitoring, rollback/recovery and accountable owners.

All protected gates remain locked. `DOMAIN_ATTACHMENT_READY=False`,
`CHAT_REDACTION_RELAY_ENABLED=false`, Learning live authority/default-deny startup,
denied Crew transport and locked Admin controls are unchanged. No changes to
`005_read_locks.sql`, runtime/owner grants, Member 2 nine-role defaults, marketplace
metadata flags, production defaults or accepting providers are authorized here.
This documentation-only PR neither deploys nor activates anything.
