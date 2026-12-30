# Review sentiment disclosure v1 - contract draft

**Status: PROPOSED FOR JOINT REVIEW; no disclosure or runtime activation approved.**
Evidence baseline: `031b701f62033d82fddba48ff3dab1bb20d1be37` (`origin/main`).
Member 3 owns the Reviews source/disclosure implementation; Member 2 reviews
identity/resource authority; Member 4 confirms ML purpose, minimal fields and
consumer operation. Ownership agreement is not an analysis grant.

## Existing boundary

[ReviewProjectionAuthority](../../services/reviews/src/main/java/lk/gigzlk/reviews/ReviewProjectionAuthority.java)
throws `REVIEW_POLICY_UNAVAILABLE`. It admits a private projection using a
reviewee UUID; it does **not** implement a per-review ML source or ML permission.
[Consumer contracts](../../ml-service/app/event_consumers/contracts.py) define
`SourceKey`, `Snapshot`, immutable `Grant` and default-denying authority/source
ports. [Composition](../../ml-service/app/event_consumers/composition.py) requires
independent source, admission and readiness bindings; selecting a profile grants
nothing. No existing endpoint, service registration or permission is claimed here.

## Proposed source and minimal fields

**Endpoint concept for review, not mounted:**
`GET /internal/v1/reviews/{reviewId}/ml-source?purpose=sentiment`.
Exact-ID retrieval only; no listing, batch export, direct Reviews DB access or
reuse of participant-facing projection permissions. A future authenticated ML
source adapter would resolve this response into the existing `Snapshot` below.
HTTP schemas/statuses, receiver audience/permission and service identity remain
unapproved; this path is not an implemented client contract.

Proposed response allowlist mirrors the existing snapshot representation:

| Field | Required meaning |
| --- | --- |
| `source` | Exactly `{domain:"reviews", kind:"review", id:<review UUID>, owner:<owner account UUID>}`. Owner is authority-bound, not caller-selected. Which Reviews party owns this binding requires Member 2/3 agreement. |
| `revision` | Positive source revision, no lower than the bound event revision. Owner/ID must exactly match the accepted event. |
| `policy_revision` | Nonempty policy reference (existing limit 200 characters), resolved against current approval rather than trusted as a self-asserted label. |
| `visibility` | `PRIVATE_ML_APPROVED` for analysis; `HIDDEN` or `DELETED` only for authorized purge. `VISIBLE` alone is insufficient. |
| `payload_json` | Canonical JSON string with only the approved sentiment input below; `{}` for `HIDDEN`/`DELETED`. Existing snapshot bound is 131072 UTF-8 bytes, not an approved content allowance. |

For `sentiment`, [processing](../../ml-service/app/event_consumers/processing.py)
passes this payload to `ReviewText` and produces advisory `review-lexicon-v1`
results. That imported input has required `text` and optional `language`.
Proposed payload: `{ "text": "<approved review text>", "language": "<approved language>" }`;
omit `language` if unavailable, without guessing. Member 4 must confirm the
language vocabulary, necessary text length, redaction policy and sufficiency of
these fields before a wire schema is ratified. Text is sensitive content and may
itself contain PII: policy must authorize the exact disclosed projection or deny
it; removing metadata does not make arbitrary review text safe.

Exclude names, email/phone, reviewer/reviewee profile details, assignment/contract
metadata, rating, moderation explanations, attachments, tokens, cookies, signed
URLs and unrelated free-text fields. The required owner UUID stays in the
restricted authority envelope, never in model input or public output. Do not
log source text, private payloads or credentials.

## Proposed purpose, current approval and provenance

The proposed sole consumer is Member 4's authenticated ML source/processing
adapter, for **private advisory review sentiment** (`sentiment`) only. No public
review publication, reputation/ranking changes, eligibility decision, training,
embedding, `review_risk`, export or downstream redisclosure is authorized. The
existing parser's candidate purpose allowlist is not permission for those uses.

Before returning text, the source must verify the current caller, exact review
and owner, requested purpose, eligible lifecycle and explicit unrevoked approval
for that source revision and policy revision. A flag, visibility string, event,
old approval, service registration or successful authentication alone is
insufficient. Missing approval/evidence or unavailable authoritative state denies
text disclosure. The storage, approver authority and freshness/revocation mechanism
for this approval are **not implemented by the inspected authority port**.

Required provenance coordination:

- Preserve the event's producer/event ID/fingerprint, source identity/owner,
  revision and bound purpose. `ml.processing.requested` is a Member 4 candidate
  event, not an approved Reviews producer/topic. Event payloads remain references,
  never review text. Event time is not proof of current approval.
- Bind source approval and policy evidence to the actual disclosed payload and
  consumer/purpose; Member 2/3/4 must agree how current local authority verifies
  that binding and handles revocation after retrieval.
- Existing [settlement](../../ml-service/app/event_consumers/postgres.py) stores
  source revision, policy revision, a fingerprint of canonical payload/policy,
  purpose and result; the processor includes baseline and `advisory_only:true`.
  These records do not independently prove consent or authorize result reads.
- Preserve current checks after waits and under settlement locks. Existing locked
  authority callbacks must be local and synchronous, with no network call or
  stale positive fallback. Same-revision changed evidence conflicts; owners must
  agree revision advancement for policy/content changes and recomputation.

## Withdrawal is purge, never analysis permission

[Worker](../../ml-service/app/event_consumers/runtime.py) never processes
`HIDDEN`/`DELETED` payloads. `Snapshot` requires their payload to be `{}`.
Settlement purges **all cached purposes for the source before stale-work
classification**, preserves the non-decreasing revision fence and makes deletion
sticky. Ordinary older non-withdrawal work cannot overwrite newer results.
A purge still requires a verified bound source and current authority; an arbitrary
untrusted deletion event must not erase another source's results.

`WITHDRAWN` is **not** an existing snapshot visibility value. Proposed mapping:
withdrawn analysis approval returns an authoritative payload-free `HIDDEN`
snapshot. Members 2/3/4 must ratify this mapping and its lifecycle/revision rules.
Neither hidden, withdrawn nor deleted status ever grants analysis. Recompute,
if later permitted for a non-deleted source, requires fresh explicit approval
and agreed revision advancement; it is not an automatic consequence of purge.
Sticky deletion must not be bypassed by a later visible/approved replay.

Existing SQL purge does not prove removal from external exports, aggregates,
backups or other caches. No such disclosure is proposed. Member 4 must define
result retention, dependent-output purge/recompute, recovery and purge evidence;
Member 3 must define reliable authoritative withdrawal discovery. Until that
end-to-end contract exists, live analysis remains blocked.

## Open review and activation gates

- **Member 2 + Member 3:** Exact owner binding, caller identity/audience and
  receiver-specific method/path/resource permission; approval issuer/evidence;
  missing/unauthorized concealment and dependency errors; freshness/revocation
  boundary and post-wait/locked checks. No service identifiers or grants are added.
- **Member 4 + Member 3:** Confirm sentiment-only purpose, language/text bounds,
  minimal PII-safe projection, permitted result readers, provenance/model version,
  retention and no public/reputation reuse. Confirm whether any further purpose
  needs its own separately reviewed contract.
- **Members 2/3/4:** Ratify withdrawal mapping, revision/policy-change semantics,
  durable withdrawal delivery/discovery, purge/recompute and restoration evidence;
  then implement and jointly test source/consumer adapters and race recovery.

This document adds no code, routes, migrations, credentials or authority.
`DOMAIN_ATTACHMENT_READY = False`, `CHAT_REDACTION_RELAY_ENABLED=false`,
Learning `005_read_locks.sql`, default-denying Crew sources and denied Crew
transport remain unchanged. Implementation, provisioning, approvals and explicit
activation authorization are required; Phase 4 E2E alone cannot authorize opening
a protected gate.
