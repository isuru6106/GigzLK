# Member 4 review: private Review sentiment v1

Status: **MEMBER 4 REVIEW CANDIDATE — JOINT RATIFICATION PENDING**.
Baseline: `main 714850bd7a0f652969584dcdc5e5344ec3639f51` (after #404).
This answers the [Member 3 disclosure draft](member3-review-sentiment-disclosure-v1.md),
specifically lines 108–112 (retention/purge/recovery) and 120–126 (ML review).
It specifies Member 4's proposed acceptance requirements, not existing runtime
enforcement or consent. **No disclosure, provisioning, transport or activation
approval is granted.** The [ratification ledger](../deployment/phase2-ratification-ledger-v1.md)
still requires separate owner approvals and explicit activation authorization.

## Purpose, input and output allowlists

Proposed sole purpose: `sentiment`, private advisory analysis of one independently
approved Review revision. No embeddings, training, review-risk/fraud scoring,
ranking, eligibility, public publication, exports or secondary use is approved.
`PRIVATE_ML_APPROVED` must reflect current explicit source/purpose/payload approval;
it is not a self-authorizing flag. Missing/unavailable/revoked approval denies.

| Boundary | Member 4 proposed limit / allowlist |
| --- | --- |
| Model input | Exact object: required `text`; optional `language`; reject extra fields, wrong types and duplicate JSON keys at the future wire boundary |
| `text` | PII-safe owner-approved projection only, 1–10,000 Unicode code points after approved redaction, nonblank, no NUL. Reject oversize; never silently truncate or log. This is a proposed stricter live minimum, not a change to offline `ReviewText` |
| `language` | Source-attested, no inference: maximum 35 characters, grammar `^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$`. Initial analysis eligibility is English (`en` or an English subtag matching that grammar). Missing/non-English language must not trigger private-text retrieval, translation or another-model fallback; fixed abstention/error mapping remains `[OPEN]` with Member 2/3 |
| Restricted source envelope | Existing `Snapshot` fields only: `source` (`domain`, `kind`, `id`, `owner`), `revision`, `policy_revision`, `visibility`, `payload_json`. Exact owner/review/revision/policy/purpose binding must be independently verified; UUIDs and policy labels are not model features or permissions |
| Result | Existing `baseline`, `advisory_only:true`, `analysis` only. `analysis.sentiment`: `positive`, `negative`, `mixed`, `unknown`; `analysis.reason`: `lexicon_match`, `missing_language`, `unsupported_language`, `no_text`, `no_sentiment_terms`; `analysis.themes`: only `communication`, `payment`, `punctuality`, `work_quality`, no duplicates. No quotes, raw text, names, IDs, free-form explanation, confidence invention or echoed metadata |

Exclude reviewer/reviewee profiles, contact details, assignment/contract metadata,
ratings, moderation explanations, attachments, credentials and signed URLs.
Text may itself contain PII. Member 3 must provide a policy-reviewed redacted
projection with approval bound to those exact bytes; until adequacy is verified,
deny disclosure. This document does not claim a PII detector/redactor exists.
No raw text is permitted in telemetry, exceptions, traces, audit receipts or public
output. Existing storage fingerprints remain restricted provenance, not consent.

Current code evidence: [ReviewText / analyze_review](../../ml-service/app/offline_review_signals.py)
accept text up to 10,000 characters (including empty text), optional syntactically
valid language and return `unknown` for missing/unsupported language. The stricter
live retrieval/PII/output policy above needs future source/adapter validation.
[Processor](../../ml-service/app/event_consumers/processing.py) uses
**`review-lexicon-v1`**, a deterministic English lexicon baseline, for sentiment.
`intfloat/multilingual-e5-small` and its pinned revision in
[`vector-model.json`](../../ml-service/vector-model.json) belong to the **separate
embedding purpose**; no E5 embedding/model download is needed or authorized here.
Representative quality, including language limits, remains acceptance work.

## Result readers and provenance

No human, dashboard, Admin, general service or public result reader is approved.
Proposed sole eligible service reader: the independently registered ML sentiment
adapter with a current explicit result-read grant for the same review/owner,
revision, policy, purpose and original invocation. Exact receiver action/audience
and registration remain `[OPEN]` with Member 2/3; until installed, deny all live
result reads. A purge grant permits deletion/fencing, not analysis or disclosure.

Restricted provenance must preserve original event producer/ID/fingerprint,
source/owner/revision, purpose, policy/approval reference, authenticated consumer,
independent grant/restore epoch, canonical payload-policy fingerprint, baseline
identifier `review-lexicon-v1`, deployed code revision and original settlement time.
New approval references/receipt fields are requirements for a reviewed design,
not newly existing DTO/database columns. Never store raw approval tokens or text
in evidence. Recheck local current authority after waits, under settlement locks
and before result disclosure; remote verification stays outside locked callbacks.

## Proposed retention and dependent-output purge

These are **new policy proposals, not implemented TTLs or approved production SLOs**:

- Private source text: processing memory only; no extra persistent ML copy, dump,
  trace or debug export. Existing Reviews owner retention is not changed here.
- Derived sentiment result: maximum **24 hours from original successful settlement**,
  or earlier approval/grant expiry, withdrawal, hide or deletion. Reads/replays
  never extend the window. Expired results must be withheld and removed; a fresh
  authorized operation is required for recomputation, never automatic renewal.
- Minimal restricted purge/provenance receipts: maximum **7 days from the recorded
  event**, with no text or result contents. Member 2/3/4 must ratify necessity and
  permitted fields. This does not authorize adding receipts to logs.
- Durable deletion/replay/restore fences are **not** covered by either TTL. Their
  exact retention horizon must cover approved replay and restore/backup windows;
  `[OPEN]` horizon/protected-store review blocks activation. Never expire a fence
  merely because a result/receipt expired, or erase owner tombstones to save space.

Withdrawal workflow: authenticate the original source and current purge authority;
ratify withdrawal-to-payload-free `HIDDEN` mapping with Member 2/3; deny analysis
and disclosure immediately; purge every cached purpose for the source; retain
the highest revision and sticky deletion fence. Track every downstream dependency
and cache with the original identity. No export/aggregate is approved; if any
dependent output exists, block closure until invalidation/recompute evidence exists.
Recompute for a non-deleted source requires fresh explicit approval and agreed
revision/policy advancement. Deleted sources cannot be resurrected by stale replay.
Existing [settlement](../../ml-service/app/event_consumers/postgres.py) purge is
foundation evidence, not proof of downstream/backup erasure or TTL enforcement.

## Evidence required before approval

- [ ] Member 2/3 confirm exact owner, source/consumer identity, result-read scopes,
  approval provenance and payload-free withdrawal/revision mapping.
- [ ] Member 3/4 ratify field/language/PII policy and the proposed retention windows;
  prove expired/revoked/foreign/malformed requests disclose zero private input/output.
- [ ] Demonstrate native hide/delete and withheld-callback revocation, all-purpose
  purge, dependent-cache acknowledgement, expiry and replay-resistant recovery.
- [ ] Restore an older backup/restart: independent missing/stale/revoked/mismatched
  control must deny reads; verify retained fences before any recomputation.
- [ ] Capture sanitized original IDs, versions, policy/grant references, baseline/code
  version and purge/absence acknowledgements in a reviewed restricted evidence
  store; unavailable evidence means unresolved, never silent purge success.

Live `PRIVATE_ML_APPROVED` disclosure/attachment remains blocked until matching
Member 2/3 provenance and withdrawal confirmation, implementation/provisioning,
joint verification and separate explicit activation approval. No code, configs,
grants, migrations or protected gates are changed by this review.
