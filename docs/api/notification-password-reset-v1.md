# Password-reset Notification delivery v1

Implemented isolated foundation, 18 December 2026, baseline main `2df6e1a`.
This implements Notification custody/template/transport; it does not activate
Auth issuance, browser reset, a service registration or a running worker.
Policy: [approved design and remaining custody gates](auth-continuity-reset-custody-policy-v1.md).

## Internal interface

`POST /internal/v1/notifications/password-reset` accepts exactly:

```json
{
  "requestId": "11111111-1111-4111-8111-111111111111",
  "recipientEmail": "synthetic@example.test",
  "resetUrl": "https://approved.example.test/approved-reset-route#synthetic-token",
  "expiresAt": "2030-01-01T12:30:00.000Z",
  "templateId": "password-reset-v1"
}
```

`Idempotency-Key` must match the UUID requestId (canonicalized lowercase).
Recipient is one bounded address <=254; URL <=2048, no control characters,
unpaired surrogates, credentials, backslashes or query string. The exact HTTPS
origin/path must be configured independently via `NOTIFICATION_RESET_ORIGIN`
and `NOTIFICATION_RESET_PATH`; no default frontend reset path is approved here.
Expiry is canonical UTC milliseconds. Auth supplies expiry and owns its30-minute
issuance/consumption policy; Notification cannot issue, consume or renew tokens.

An authorized new durable request returns202; an identical caller-scoped retry
returns200; changed content or cross-template reuse of `(callerId,requestId)`
returns409 `IDEMPOTENCY_CONFLICT`. Malformed header UUID returns400; invalid reset
DTO returns422 `INVALID_PASSWORD_RESET_REQUEST`. A new job inside the existing
two-minute delivery cutoff returns422 `DELIVERY_WINDOW_CLOSED`; identical saved
requests recover before applying the cutoff. An unset reset URL policy denies.

Generic caller-scoped recovery covers verification and reset jobs:

| Method/path | Result |
| --- | --- |
| GET `/internal/v1/notifications/by-request/{requestId}` |200 safe saved metadata |
| GET `/internal/v1/notifications/{notificationId}` |200 safe saved metadata |
| POST `/internal/v1/notifications/{notificationId}/cancel` |empty body,200 saved cancellation outcome |

Missing/foreign records share404 `NOTIFICATION_NOT_FOUND`. Metadata contains only
`notificationId,requestId,status,deliveryOutcome,expiresAt,attempts,cancellationRequested`.
No recipient, token-bearing URL, provider reference or raw error is returned.
All responses are no-store. Browser reset enumeration handling remains Auth/BFF
owned: no account-specific SMTP outcome may appear in a reset-request response.

`SUBMIT_PASSWORD_RESET` is separate from `SUBMIT_VERIFICATION`. Generic recovery
now explicitly requires `READ_NOTIFICATION` / `CANCEL_NOTIFICATION`; former
verification-only permission names do not silently expand to reset data.
`NotificationServiceAuth` remains default-denying `SERVICE_AUTH_UNAVAILABLE`.
The [explicit local DB-backed binding](../deployment/member3-local-accepting-bindings-v1.md)
can install registered proof/replay/current-operation checks in an isolated fixture.
Shared Auth registration and production acceptance remain joint gates.

## Persistence, delivery and recovery

New additive migration `20261218220000_password_reset_delivery` changes only the
existing CHECK vocabulary to include both templates. Earlier migrations are
untouched. Existing uniqueness, serializable retry, encryption, claims, expiry,
retention and cancellation machinery is reused. The purpose participates in the
keyed fingerprint; legacy verification fingerprints remain compatible. Reset
recipient/link live only in encrypted transient payload, never plaintext outbox.

Subject is **Reset your GigZLK password**; text and escaped HTML contain the link
and UTC expiry, with no attachments or URL/file fetching. Normal SMTP retains
its TLS/STARTTLS, credential and HTTPS-link checks. No verification-template reuse.

Current shared worker limits remain five attempts, no new attempt within two
minutes of expiry and metadata retention until seven days after expiry. Sensitive
payload is deleted on terminal handling/expiry. Confirmed retryable NOT_SENT may
retry; timeout/claim loss/uncertain acknowledgement remains MAY_HAVE_BEEN_SENT /
DELIVERY_UNKNOWN and is not automatically resent. Cancellation before dispatch
removes queued payload and records intent; the API leaves status/claims to the
restricted worker, which settles cancellation during recovery. A200 cancellation
response is saved intent, not necessarily a terminal CANCELLED status.
SENDING/unknown only records intent and never confirms
that sending was prevented. Auth invalidates superseded tokens independently.

Lookup the original request before retry. Missing/undisclosable or purged recovery
does not authorize a new delivery identity/token. SMTP acceptance is not inbox
delivery; Message-ID alone is not a provider deduplication/reconciliation guarantee.

## Local Mailpit boundary

The [separate development runner](../deployment/notification-worker-local.md)
permits only pinned Mailpit endpoints, synthetic addresses and a dedicated test
schema. It sends real SMTP to that local sink, not to an external email provider.
No normal SMTP fallback or production plaintext mode is introduced. A sink can
retain readable message content, so only synthetic reset links/recipients belong
there. Never queue a real account reset merely to demonstrate the adapter.

Live Auth issuance-to-delivery recovery, encrypted-key custody/rotation, approved
browser URL/token removal, registry grants, provider reconciliation and production
activation remain pending. This service change neither proves nor enables them.
