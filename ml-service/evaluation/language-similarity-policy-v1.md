# Explicit language-aware similarity policy v1

Status: **opt-in policy utility only; no production activation or quality approval**.
No host, endpoint, consumer or startup reads the new profile automatically.
The later [Step 4 candidate](../../docs/deployment/member4-ml-step4-activation-v1.md)
arms the code capability, but normal startup and live approval still deny.
This policy does not supply session, resource, disclosure, replay or restore authority.

## Compatibility and explicit configuration

Existing `SimilarityPolicy({"e5": floor}).select("e5", scores, k=3)` callers and
their result schema are unchanged. The new `LanguageSimilarityPolicy` wraps that
policy rather than changing its global-threshold contract:

```python
from app.abstention import LanguageSimilarityPolicy

# reviewed_floors is a separately reviewed, already-parsed configuration:
# {"en": {"e5": ...}, "si": {"e5": ...}, "si-Latn": {"e5": ...}}
policy = LanguageSimilarityPolicy(reviewed_floors)
result = policy.select("e5", candidate_scores, language="si", k=3)
```

All three exact language tags are required in configuration, with the same
nonempty method set in each. Every floor follows the existing method bounds:
finite numeric >0, E5/Jaccard <=1, BM25 <=1,000,000; booleans/strings are not numbers.
No implicit language detection, aliases, normalization or English fallback occurs.
Missing/unknown/malformed language, method or configuration raises only fixed
`ML_ABSTENTION_CONFIGURATION`. The caller must supply an appropriate reviewed
language tag; a browser header or model guess cannot establish resource permission.
Any surrounding raw JSON parser must reject duplicate keys; this utility validates
the parsed mapping, not a raw config file or external producer's identity.

Configuration is copied into immutable internal settings. Selection snapshots the
bounded score maps, validates finite method-appropriate values and candidate IDs,
and preserves E5 score-descending/ID tie order. Scores equal to a floor qualify.
The wrapper adds `language` and `bm25_rescue_applied` metadata. Legacy results gain
no fields. A verified empty candidate pool returns `NO_MATCH`; invalid/unavailable
scores raise `ML_RETRIEVAL_SCORES_UNAVAILABLE`, never a fabricated empty success.

## Optional exploratory profile

[exploratory-language-policy-v1.json](exploratory-language-policy-v1.json) contains
numeric configuration only, with `EXPLORATORY_FICTIONAL_DRAFT_CALIBRATED_NOT_ACCEPTANCE`
status, attachment false and **`bm25_rescue_enabled: false`**. It is a reference
profile, not a loader, automatic default or permission to enable consumers.

Its draft E5 floors are English 0.8575847862597541, Sinhala
0.8414226699898305, and Singlish (`si-Latn`) 0.8449337381978552. These were explored
on fictional draft inputs with human labels and reused test data. They are **not
final production thresholds** or representative-data acceptance. No raw draft,
local findings file, label, query text or candidate profile is included here.

Owners must approve fresh real-data validation, language-specific error tolerances,
stability/rounding margins, provenance and explicit activation separately. Do not
install this profile into production simply because its syntax/unit tests pass.

## BM25 rescue is separately disabled by default

Construction defaults to `bm25_rescue_enabled=False`. Supplying lexical scores or
a rescue configuration cannot change that flag; disabled paths do not consume
lexical input. The flag is immutable after construction. Invalid supplied rescue
configuration is rejected even when the flag is off, preventing latent mistakes.

For an explicitly approved experiment, pass `bm25_rescue_enabled=True` **and** a
validated rescue mapping. The flag alone is not approval, and a true value without
complete settings fails closed. Rescue is E5-only. Its mapping has exactly:

```text
low_similarity_threshold: finite E5 floor >0
high_similarity_threshold: finite E5 floor >low and <=1
languages:
  en: null | rule
  si: null | rule
  si-Latn: null | rule
```

A rule is either `{"mode":"POSITIVE_OVERLAP"}` (BM25 strictly >0), or
`{"mode":"MIN_SCORE","min_score":<finite number >0 and <=1000000>}`. Null
disables rescue for that language and retains its ordinary language floor. At least
one rule must be enabled and E5 must be configured. Unknown/extra keys or invalid
modes/bounds deny construction. The profile uses null for English, positive overlap
for Sinhala, and minimum BM25 8.107067276270271 for Singlish; these remain exploratory.

For each candidate independently, active rescue uses:

`E5 >= low AND (E5 >= high OR same_candidate_BM25 passes its configured rule)`.

This is a separate selection mode: it uses its explicitly configured low/high E5
band, not the ordinary language floor. Results expose the effective low floor,
`high_similarity_threshold`, original `language_min_similarity_threshold`, rescue
mode and applicable BM25 minimum. `bm25_rescue_applied` means the policy mode ran,
not that a result was delivered, a candidate was authorized, or a low-band rescue
necessarily occurred. No raw lexical scores/provider details enter the result.

Active rescue requires a complete valid BM25 map with **exactly the same candidate
IDs** as the E5 map, even for high-confidence candidates. Missing/corrupt/misaligned
lexical data raises a fixed score-unavailable error; it cannot silently fall back to
the low E5 floor, zero-filled scores or a successful empty response. Candidate
eligibility is filtered across the full pool **before** limiting K; BM25 never
reorders or substitutes for E5 scores. Both maps are bounded to 10,000 candidates.

Pool alignment does not prove authorization, freshness, model/source revision or
score provenance. The future accepting caller must independently bind both maps to
the same currently authorized snapshot and preserve all disclosure/commit fencing.
This PR installs no such caller. Fresh real-data validation and explicit joint
sign-off remain prerequisites before any live use.

## Isolated verification

From `ml-service`, using the existing test environment, without weights/network:

```sh
python -B -m pytest tests/test_abstention.py tests/test_language_abstention.py -q -p no:cacheprovider
python -B -m pytest tests -q -p no:cacheprovider
```

Unit fixtures cover all languages and exact floors, default-off behavior, malformed
configuration, missing language, same-candidate binding, strict lexical dependency
failure, filtering before K, stable ordering and legacy API compatibility. Passing
these tests establishes policy implementation behavior, not representative quality,
live authority, operational readiness or activation approval.
