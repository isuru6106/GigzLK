# Recipient Inbox authority: outstanding Phase 2 sign-offs

Status: **DENIED; no accepting authority, producer profile or broker activation.**
Baseline `cb18649`; this is an acceptance checklist, not a permission grant.
[RecipientInboxAuthority](../../services/notification/src/recipient-inbox.ts)
still rejects `admit` with `INBOX_AUTHORITY_UNAVAILABLE`. No Notification source
or registration changes are included. SMTP/verification/reset fixture success
cannot supply business-event or recipient/resource authority.

| Owner | Exact agreement/evidence required before implementation or acceptance |
| --- | --- |
| Member 2 + Member 3 | Registered inbound service identity, issuer/subject/audience/key ownership and receiver-specific permissions for `LIST`, `MARK_READ`, `DISCLOSE` and event intake; delegated session/custody association where needed; durable replay admission semantics; request-bound immutable principal and current revocation checks after waits, locks and before result disclosure. Session-check permission alone grants none of these actions. |
| Member 2 + resource owner + Member 3 | Authoritative account-to-recipient/resource binding, exact ownership/lifecycle rules, historical visibility and role exceptions, missing/foreign concealment, dependency failure/error classification and the accepted freshness/mutation/disclosure boundary. Never trust a recipient ID supplied by a producer or browser. |
| Each producer owner + Member 3 | Approved event name/version/exact payload allowlist, producer identity, immutable event ID and aggregate/resource/version/partition binding, canonical fingerprint and conflict rules, recipient/template resolution and permitted minimal fields. Specify producer/resource permission revocation, obsolete/suppressed events, ordering/gaps/bootstrap and withdrawal/cancellation effects. No provisional topic/schema is promoted to live by documentation. |
| Member 4 + producer/consumer owners | Exact topics, broker/TLS/ACL ownership, retention and replay horizons, bounded concurrency/capacity and timeouts, retry/dead-letter/recovery rules, ordering/offset custody and operational monitoring. Prove intake-before-ack, durable consumer deduplication and restart/replay recovery with restricted runtime roles. |
| Members 2/3/4 + producer owners | Joint foreign-recipient/session-revocation/unknown-authority tests and uncertain acceptance/delivery recovery; approve no raw sensitive payload logging; distinguish broker ACK, durable Notification acceptance, provider acceptance and recipient delivery. Missing/undisclosable lookup is unresolved, not authority to mint a replacement operation or resend. |

Maintain these as distinct approvals: source/event policy, recipient/resource
policy, receiving-service identity, broker/provisioning and operational acceptance.
A producer registration, mail-delivery test, broker availability or Phase 4 E2E
alone cannot replace any of them. Exact numeric retention/retry choices remain
open rather than inferred from verification/reset workers.

After reviewed contracts, Member 3 can implement the receiving adapters and
recipient isolation tests; an independently reviewed authority must re-evaluate
mutable grants and resource/session state, without stale positive fallback.
Until implementation/provisioning, joint verification and explicit scoped activation
are complete, keep `RecipientInboxAuthority` and business-event profiles denied.

References: [ratification ledger](../deployment/phase2-ratification-ledger-v1.md),
[Notification boundary](member3-notification-boundary-v1.md).
