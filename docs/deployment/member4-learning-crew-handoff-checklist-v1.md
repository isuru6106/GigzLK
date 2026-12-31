# Member 4 Phase 2 handoff checklist: Learning, Crew and ML

Baseline: `main 1dc40cf` (includes platform readiness #415).
Status: **INPUTS / JOINT REVIEW REQUIRED — NOT ACTIVATION APPROVAL**.
All unchecked items remain open; this document does not ratify a receiver schema,
apply grants, install accepting providers or authorize deployment. Supply non-secret
registration IDs/public-key references and evidence only; never send private keys,
access tokens, cookies, passwords or `.env` contents in PRs/handoff comments.

## Learning: exact inputs before Member 4 can compose real ports

Existing receiving contracts:
[`LearningBridgePorts`](../../services/learning/src/delegation-bridge.ts),
[`LearningCallerRegistration`](../../services/learning/src/auth-read-authority.ts),
[`LearningSessionSettings`](../../services/learning/src/auth-session-client.ts).
Member 1's [custody handoff](../api/member1-learning-invocation-custody-v1.md) is an
implementation candidate, not acceptance of the cross-service transport below.

| Required input / port | Supplying owner and exact deliverable | Acceptance boundary |
| --- | --- | --- |
| Delegation issuer and receiving registration | **M1 + M2:** approved `id`, `version`, `issuer`, `subject`, Learning `audience`, distinct `authAudience`, `callerScope`, `restoreEpoch`, `preflightMs`; issuer adapter for existing `LearningReadOptions.authority` | Bind exact original invocation/operation, account/session, course, action pair, delegation ID/version and expiry; no browser identity selector or permission inferred from session/profile facts |
| `verifyServiceAssertion` | **M2 + M1:** receiving BFF-to-Learning issuer/subject/audience registration, current RSA public keys/`kid`s, rotation/revocation owner, exact verified assertion format and durable replay namespace | Use Auth's actual verifier/current key registration, not parsing/equality alone. Learning audience is distinct from Auth audience; exact values/keys remain **[OPEN]** for receiving review |
| Learning-to-Auth session lookup | **M2:** reviewed Auth origin, issuer/subject, `authAudience`, `keyId`, approved private-key custody reference, timeout/capacity and registration-current check | Existing local template issuer/subject is `urn:gigzlk:local:service:learning`, audience `urn:gigzlk:local:auth`, session-check only. `learning-reviewed-test` and placeholder PEM are NOT live keys/registration; no resource grant |
| `consumeInvocation` / replay attachment | **M1 supplies original persisted ticket/association; M4 owns receiving replay implementation; M2 reviews caller binding:** exact authenticated transport, consume-once semantics, transaction/uncertainty contract, replay schema/retention, restricted-role SQL and current grant source | BFF reserve/associate receipt is not receiver consumption. Atomically retain original invocation and exact delegation; timeout/lost ACK never permits replacement/re-issuance. Duplicate, changed binding and recovery rules need joint tests |
| `readCustody` | **M1:** reviewed attachment to `createLocalAcceptingBffHost(...).learning.readCustody(evidence, signal)`, current encrypted custody resolution, cross-process logout/revocation propagation and deadline behavior | This is a server-only typed host port, NOT an existing HTTP custody endpoint. If process separation needs transport, its endpoint/auth/schema are **[OPEN]**; never invent a browser/BFF token-export route |
| `readLocalControl` + `assertIndependentCurrent` | **M4 owns provider/provisioning; M1/M2 confirm fencing inputs:** independently protected store owner/location/access separation, exact authority/epoch, current checkpoint, update/revocation authorization, rotation and restart/restore reconciliation | Existing `LearningProtectedControlStore.readVerified/compareAndSwap` is an abstraction, not deployed rollback-resistant storage. Record/checkpoint must remain outside application restore; restoring both cannot be detected by the adapter |
| `requireCurrent` | **M1/M2/M4:** reviewed resource/grant owner, exact learner/course/action/registration/delegation versions, revocation propagation and current policy snapshots | READ+DISCLOSE or READ_PROGRESS+DISCLOSE only. Local callbacks must be synchronous/bounded, no network under locks; recheck after waits and before disclosure. Session validity alone grants none of these actions |

Source references: [BFF options/ticket](../../apps/marketplace/server/upstreams/learning-read-business.ts),
[Auth registration template](../../services/auth/config/examples/learning-assertion-keys.template.json),
[independent-control contract](../../services/learning/src/independent-control.ts) and
[provisioning/limits](member4-learning-independent-control-v1.md).

- [ ] M1 confirms original receipt/delegation association, server-only custody wiring,
  uncertain-outcome retention and immediate local denial plus cross-process evidence.
- [ ] M2 confirms BOTH receiver-specific registrations/key rotation and authoritative
  session invalidity/revocation mapping; Auth availability is not resource authority.
- [ ] M4 reviews/provisions real replay/resource/control providers and restricted
  roles without altering `005_read_locks.sql` or using an owner pool at runtime.
- [ ] Joint tests use composed real providers: replay/changed binding, logout/session/
  grant/key withdrawal during withheld reads and lock waits, unavailable dependencies,
  uncertain consumption, and restart/restore with missing/stale/revoked/mismatched
  independent control. Existing tests are foundations, not proof of live attachment.
  References: [bridge tests](../../services/learning/test/delegation-bridge.cjs),
  [control tests](../../services/learning/test/independent-control.cjs),
  [native Auth tests](../../services/learning/test/integration/auth-native.cjs),
  [restore drill](../../services/learning/test/integration/restore-fence.cjs).
- [ ] Obtain separate environment activation approval. `main.ts` and
  `learning.module.ts` remain default-denying until a later reviewed wiring PR.

## Crew: inputs after Crew PR 3 joint ratification, before transport replacement

[Receiver schema/design](../api/member2-marketplace-shift-crew-receiver-schema-v1.md)
and [M4 provisioning review](member4-crew-receiver-provisioning-fencing-v1.md) govern.
Member 1's design non-objection is NOT joint ratification. **M2/M4 approval of exact
receiving schema, durable writer/operation binding and negative/historical semantics
is still required.** Proposal SQL stays outside active migration plans.

- [ ] **M2:** implemented authoritative Marketplace shift/Job lookup and immutable
  shift-to-Job/Offer/Contract association; owner-authorized writer, consent/lifecycle,
  current eligibility vs historical disclosure, exact native snapshot/version binding.
- [ ] **M2:** persisted issuance/provenance of canonical `gzs1.<43>` (Marketplace),
  `gza1.<43>` / `gzc1.<43>` (Contract), each 32 random bytes in unpadded base64url.
  Syntax/equality is not issuer authenticity, consent, eligibility or a permission.
- [ ] **M2 + M4:** ratify and implement `RESOLVE_CREW_OWNER_ASSOCIATION` for proposed
  POST `/internal/v1/contracts/crew/operations/:operationId/resolve`, and
  `LOOKUP_CREW_OWNER_ASSOCIATION` for proposed GET
  `/internal/v1/contracts/crew/operations/:operationId`. Both remain unmounted;
  owner lookup never creates an association/Offer/Contract or impersonates Worker.
- [ ] **M2:** independent Contract registration for proposed issuer AND subject
  `urn:gigzlk:local:service:crew-dispatch`, audience `urn:gigzlk:local:contract`,
  current public keys/`kid`s, exact caller/resource scopes and replay. Separate Auth
  audience `urn:gigzlk:local:auth` permits session-check only, not Contract actions.
- [ ] **M1/M2:** retain original server-verified operation/account and exact nine-field
  `AssignmentWork`: `callerScope`, `operationId`, `requestId`, `invitationId`,
  `requesterId`, `workerId`, `roleId`, `shiftId`, `shiftRevision`. POST path/body
  operation and UUID Idempotency-Key agree; GET has no body/query. Confirmed result
  binds `assignmentId`, `contractId`, `assignmentRevision`, `acceptedContractRevision`.
- [ ] **M2/M4:** agree PENDING/UNKNOWN/REJECTED and historical-recovery translations,
  concealed 404, changed-binding 409 and fixed error allowlist. Verified native user
  invalidity alone becomes 401 SESSION_INVALID; service-proof/unclassified upstream
  401 stays sanitized 503. Missing/uncertain lookup never authorizes replacement.
- [ ] **M2 supplies SQL; M4 verifies:** non-owner receiver/read roles, separately scoped
  replay INSERT and owner-authorized writer, no blanket DML/DDL/cross-service grants;
  capacity/retention/recovery horizons, independent restore authority and rollover.
- [ ] **M4 transport PR only after ratification:** approved private origin/TLS/client
  proof; existing total wait at most 3000 ms and streaming response cap 8192 bytes;
  no redirects/compression/duplicate fields; reserve capacity until underlying work
  settles. Fresh assertion per retry, original business identity unchanged; after
  attempted/uncertain submission use original-operation lookup, never blind resend.
- [ ] Joint restricted-role/native tests: wrong account/role/shift/token, stale binding,
  replay, observed post-lock/pre-COMMIT revocation, withheld transport/late settlement,
  uncertain ACK/commit and independent restore fencing, then explicit activation review.

Actual wire schemas/bounds: [assignment-contract.ts](../../services/crew-dispatch/src/assignment-contract.ts).
[Throwing transport](../../services/crew-dispatch/src/assignments.ts) remains unchanged.

## ML: readiness before any DOMAIN_ATTACHMENT_READY activation proposal

Verified [Dockerfile](../../ml-service/Dockerfile): installs `requirements-lock.txt`,
copies `app/` only, runs non-root FastAPI. It still omits `vector-model.json` and
`scripts/` plus optional consumer/model dependencies; it is not an accepting worker
image. Separate reviewed packaging must include pinned compatible consumer/vector
locks, required helpers/manifests and verified read-only cached assets, with no
private data/secrets in build context or download fallback.

- [ ] **M4 + source owners:** approve representative, independently labeled held-out
  data/language slices (English/Sinhala/Tamil subject to ratification), hard alternatives,
  multi/no-match queries, leakage-safe splits and stronger lexical baselines.
  Freeze purpose-specific sentiment/risk/fair-pay quality/abstention criteria BEFORE
  held-out evaluation. Synthetic fixtures and dry-run latency are not acceptance.
- [ ] **M2/M3/source owners + M4:** approve exact source/owner/revision/purpose,
  PRIVATE_ML_APPROVED provenance, receiving/producer registration, withdrawal purge,
  readers/retention and independent freshness/restore providers; no approval by label.
- [ ] **M4:** actual cache-only hash/load/encode and representative concurrency/latency/
  memory evidence; hard inference deadlines/process isolation and bounded capacity.
  Current synchronous Worker cannot interrupt a blocked encoder; injected timeout
  tests prove fail-closed result handling, not automatic cancellation or durability.
- [ ] **M4 + receiving owners:** broker TLS/ACL/topics, durable replay/ACK/recovery,
  reviewed limits and real ML exporters/alerts/delivery. New platform configs are
  candidates, not exporter implementation or operational acceptance.
- [ ] Joint native failure/withdrawal/restore tests and explicit named-environment
  activation authorization. Phase 4 E2E alone cannot unlock the gate.

Use the [held-out protocol and failure-matrix limits](../../ml-service/evaluation/representative-evaluation-protocol-v1.md),
[ML preflight limits](member4-ml-attachment-preflight-v1.md) and
[platform/backup candidate](member4-platform-observability-backup-readiness-v1.md).
No representative acceptance, live cross-service approval or cloud deployment is
claimed here. DOMAIN_ATTACHMENT_READY=False, CHAT_REDACTION_RELAY_ENABLED=false,
005_read_locks.sql, throwing Crew transport and locked Admin remain untouched.
