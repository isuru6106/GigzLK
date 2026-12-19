# Member 2 review of Member 1 PR346

Reviewed exact head b155423840f615578f7e614f37ece1fc0c7029ce, base main81f0011.
Verdict: catalogue vocabulary and isolated snapshot/bootstrap direction supported;
NOT full Auth interoperability or accepting-runtime sign-off. All default-denying
providers, restore authority and domainAttachmentReady values remain unchanged.
No merge or deployment performed. Member1 files/worktrees were not edited.

## Implemented catalogue alignment

The pure packages/bff/job-catalogues.ts is included byte-for-byte from that head
as an explicit reviewed dependency, not a second hand-maintained vocabulary.
When346 merges, the identical shared file should disappear from this branch's
relative diff. No other Member1 files were copied into the working branch.

Native JobPublication accepts an optional JobCatalogueContract containing the
exact jobCatalogueVersion and isJobCatalogueValue exports. MarketplaceModule's
explicit catalogue argument and MarketplaceHttpModule.withOptions({jobCatalogue})
pass the same module through. Normal runtime supplies none; no env switch or new
accepting registration is added. This port avoids changing the native src/dist
layout or importing TypeScript source outside the service Docker build context.

With that exact module explicitly supplied: all6 category IDs,25 district IDs
and4 shift IDs validate by case-sensitive exact equality. Display labels, spaces,
case variants, arrays, nulls, unknown IDs and comma lists reject400 INVALID_REQUEST.
All selected fields validate; one unknown field prevents the request even if the
others are known. Valid metadata selectors still fail503 JOB_FILTER_NOT_AVAILABLE
before SQL because no authoritative columns, publisher write DTO, backfill or
population/readiness authority is installed. No unfiltered200 or successful empty
fallback is introduced. AND/equality SQL is NOT claimed implemented yet.

If the module is missing, wrong-version or asynchronous, metadata validation
fails unavailable. Keyword/budget/sort pagination and anonymous q/after/limit are
unchanged. Auth failures never become anonymous reads. Member1's package validators
and native publication DTOs grant no publisher/session authority.

## Exact Auth differences before joint attachment

| Area | PR346 | Current Member2 isolated store | Required alignment |
|---|---|---|---|
| File ownership | server/auth/preauth-context.ts exports factory/contract | Previously used the same filename for a PostgreSQL implementation | Renamed Member2 file to postgres-preauth-context.ts and SQL likewise. No Member1 source overwrite/competing factory. |
| Context fields | selector,contextId,epoch,origin,application,issuedAt,expiresAt; IDs are43-char random base64url | UUID contextId and configured UUID restore/control epoch; audience plus checkedAt/csrfExpiresAt; selector digest only | Member2 must implement PreauthContextStore using exact opaque context/epoch identifiers, without equating global restore epoch with per-context bffEpoch. Preserve selector hashing and explicit independent restore scope. No implicit UUID conversion. |
| Store lifecycle | resolveOrCreate -> issueCsrf; requireCsrf takes original resolved context/token/time | Atomic request-oriented bootstrap/requireCsrf; DB-owned timestamps | Implement those exact store ports with DB-time rechecks under locks and immutable candidate/context identity; review timestamp ownership and failure/retention between steps. |
| Proof shape | PayloadProofV1: callerIssuer,application,contextBinding,bffEpoch,stage,structured payloadCommitment,admission | BoundPreauthProof: caller,applicationAudience,contextId,epoch,string commitment; no stage/admission | Replace the private isolated snapshot shape with PayloadProofV1 when the binding/encoding is agreed. PAYLOAD requires null admission; LOGIN VERIFICATION pins all4 original admission fields. No inferred association. |
| Proof authority | snapshotPayloadProof checks syntax/exact independently supplied binding; explicitly unsigned | Missing verifier/protocol default-denies; labelled synthetic verifier only in tests | Independently authenticate registered issuer/key/audience and original durable context/operation. Snapshot equality, DTO validation or possession of IDs is not proof. |
| Proof bytes | HMAC-SHA-256/keyId/digest envelope proposed; canonical bytes not defined | No approved commitment encoder/verifier | Members1/2/4 must agree canonical payload representation, purpose separation, key issuer/custody/rotation, deadline/skew and local current-authority/revocation/restore checks. PR346 does not yet ratify an encoding. Do not invent one here. |
| GET surface/errors | exact origin/path, unknown/stale cookie503, absence of Origin/Fetch Metadata allowed | unknown/stale401; stricter Origin/Fetch Metadata absence handling | Select exact browser mappings/source policy before mounting. Neither version clears errors' cookies or replaces stale contexts. |
| Cookie expiry | Expires plus computed Max-Age | fixed Expires only | Max-Age takes precedence in browsers and is relative to receipt; a delayed response can outlive the absolute Expires value. Use Expires-only or qualify the browser-expiry claim; DB expiry remains authoritative in all cases. |

The15m absolute context,5m maximum CSRF, host-only HttpOnly/SameSite=Lax cookie,
Secure HTTPS rule, no renewal of existing cookies, appended per-tab tokens and
server-side expiry/capacity denial align. Neither pre-auth component is installed
in normal routing. __Host-gigzlk-recovery and authenticated custody remain separate.

## First-cookie concurrency gate

Both implementations can create two independent contexts for simultaneous requests
without a cookie. This is correctly documented by346; established-cookie tab reuse
does not solve first contact. Member2's real PostgreSQL regression now proves two
successful independent allocations, not shared browser authority. A delayed first
Set-Cookie can overwrite another first response. No context merge, credential lookup,
automatic operation replacement or accepting login is authorized by this result.

Members1/2/4 still own the reviewed first-contact coordination, cookie-confirmation
sequence and stale-response/operation fencing tests before credential submission
and authenticated delivery can be enabled. Existing/quarantined custody and
unresolved operations must be resolved first; no-cookie alone is not replacement
authority. Keep accepting proof/custody routing disconnected until then.

## Verification and handoff

-346's exact source copied to disposable review directory:7 bootstrap model tests
 and2 proof snapshot tests pass. These use in-memory synthetic authority, not DB
 acceptance or a trusted issuer. No full346 UI/Playwright/hosted CI claim is made.
-Member2 real PostgreSQL pre-auth runner:11 tests pass (parent plus10 nested),
 including simultaneous no-cookie allocations, default denial, expiry and lost ACK.
-Native Marketplace build passes. Focused existing owned PostgreSQL/HTTP runner:
 72 tests plus9 runtime tests pass, with catalogue values/unknown400 vs known503,
 unchanged anonymous projection and no accepting writes. Missing/wrong-version/asynchronous catalogue decisions also deny503 with no SQL.
-BFF typecheck/lint pass;210 BFF tests pass after the rename and shared dependency.
-git diff --check passes; shared catalogue Git blob matches346 exactly:
 ccdd8d9074eb9374446e21e1ab15740621d6537c.

Ready-to-share: Member2 supports346's isolated catalogue/snapshot direction and
has wired exact catalogue validation through an explicit composition port. Normal
runtime and valid-but-unpopulated filters remain unavailable. Full Auth attachment
is not aligned yet: opaque IDs/store ports, PayloadProofV1 stage/admission fields,
canonical commitment/issuer authority, expiry wording/error mappings and first-cookie
coordination need the listed changes/agreement. No gate unlock is approved.

## Ratified alignment decisions ? post-346 re-audit

These four directions are ratified by the project owner for implementation; they
supersede the earlier pending design choices above. They authorize no activation.

1. Use346's43-character random base64url per-context IDs. Keep the independent
   restore/control epoch distinct; never implicitly convert UUIDs. Follow-up:
   change isolated PostgreSQL context/CSRF ID/epoch columns and composite bindings
   to these opaque values, retaining a separate restore/control epoch column.
2. Use one PreauthContextStore behind createPreauthBootstrap. DB time is
   authoritative; uncertain allocations remain retained. Follow-up: replace the
   request-oriented Member2 bootstrap with resolveOrCreate/issueCsrf/requireCsrf
   store methods, preserving candidate identity and under-lock time/security checks.
   The older isolated store remains unmounted and cannot substitute for this port.
3. Adopt PayloadProofV1 with stage, structured commitment, exact original admission
   association, deterministic UTF-8 encoding and registered issuer/key/audience
   authority. Follow-up: replace BoundPreauthProof, install the reviewed deterministic
   encoder with golden byte vectors for each exact DTO, then bind verification to
   original durable context/operation and current local registered authority. No
   byte-frame/normalization convention or accepting verifier is invented here.
4. Use Expires-only cookies with DB absolute expiry authoritative. Implemented by this PR in
   the factory merged by346 with a regression forbidding Max-Age; the Member2 store already
   used Expires-only. Serialized cross-tab first-contact bootstrap and a pending
   fence after uncertainty are required. Follow-up: Member1's browser coordination
   and durable pending/fencing composition must precede first credential submission;
   merely serializing server transactions cannot identify simultaneous cookie-less
   tabs. The isolated two-allocation regression demonstrates the current gap.

The reset-timeout correction is independent of these remaining store/proof/browser
changes. No runtime provider, accepting custody, restore authority or live sender
is enabled by this branch. Full accepting integration remains blocked.
