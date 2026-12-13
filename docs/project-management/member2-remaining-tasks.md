# Member 2 remaining work

Snapshot: 13 December 2026 (Asia/Colombo), origin/main at `eab3452e8012ecad09129cc91974a4db00e61957`.
Merged: #323 (f8140af), #324 (dfa6e3f), #325 (4235d42), #326 (99a13b8), #327 (eab3452).
Completed below means implemented/tested non-production scope, not production activation.

## Completed ? do not repeat

- [x] Phase 1 User/Marketplace/Contract builds, migrations and persistence, plus
  Auth/JNP recovery foundations and transactional outbox/retry implementation.
- [x] Phase 2 bounded non-production Auth -> User -> Marketplace -> Contract HTTP
  adapters/handoff/reconciliation (#323), consumer assertion transports (#324/#325),
  exact five-field completion projection binding and restricted-role fixture isolation.

These are bounded implementation milestones. See the [checklist](member2-checklist.md)
for exact evidence, retained historical results and limitations.

## Phase 3 ? next steps (not complete)

- [ ] VPS production database schema/migration and least-privilege role deployment,
  including separate provisioning/revocation ownership and migration rollout review.
- [ ] Production runtime consumer authority ratification: issuer/key/audience/action,
  delegation, resource/disclosure scope, freshness, budgets/TLS and protected restore.
  Browser/context/payload custody and accepting Auth authority still require review.
- [ ] Live VPS job-to-contract end-to-end smoke test using deployed dependencies,
  reviewed authority and captured negative-path/reconciliation evidence.
- [ ] Complete accepting replacement workflow/linkage and expanded authoritative
  completion/Payment/Reviews policies. A candidate projection is not business authority.
- [ ] Approve Contract activation/completion event semantics and real Kafka topic/schema
  registrations/ACLs before enabling their implemented default-denying boundaries.
- [ ] Review retention/release, session-reference inventory and retirement independently.

## Phase 4 ? shared project next steps (not complete)

These are tracked dependencies, not a reassignment of Member 1/3/4 ownership.
Member 2 supplies backend/API coordination where needed.

- [ ] Public Landing Page.
- [ ] Technical SEO.
- [ ] PayHere mandatory legal pages: Terms, Privacy, Refund and Contact; review and
  publish actual pages. Merged #326's gated PayHere adapter does not complete them.
- [ ] Marketplace UI screens and their reviewed backend/BFF integration.

## Authority boundaries still pending

- [ ] Member 1/2: accepting browser/context/payload authority and custody/delivery.
- [ ] Member 2/3: replacement finality/linkage, lifecycle eligibility and expanded
  authoritative completion binding; no acceptance-as-funding or projection-as-release.
- [ ] Each consumer owner and Member 4: independent production registration, disclosure,
  deployment budgets/TLS/keys, restore fencing and joint acceptance.

Existing Auth browser-custody, Contract activation/completion event and unapproved
Kafka registration boundaries remain implemented but gated (default-deny).
No service code, controls, workers, configs or other members' trackers change here.
