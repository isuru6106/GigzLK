# Member 1 remaining work

Marketplace listing follow-up (user-confirmed target, not Claim.jobId): local
`feat/member1-jnp-cancel-01-domain-wiring` implements the default-denying BFF
listing-cancel route, real listing-close adapter, durable original listing intent
and session quarantine/disclosure bridge. Before opening a PR, report the new
listing scope separately from merged Auth admission work and agree Member 2's
real publisher/session custody/permission binding plus Member 4's listing-specific
ticket/issuer/restore/budget/reconciliation adapter. Current tests deliberately
use synthetic session/permission/ticket authority around real HTTP/JWT/SQL/fence.
No admission-cancellation grant closes a listing; no activation switch or accepting
normal provider exists. See the 9 December listing supplement in
`docs/api/member1-jnp-boundary-hooks-v1.md` for exact request/status/evidence scope.

Lifecycle follow-up on #294 exports optional actual BFF custody transaction hooks
for #293/#295 alignment (see proposal details below). Direct restricted-LOGIN tests
now total 25 joint groups, with synthetic callback authority; unit/regression total
85. No accepting durable-fence adapter is attached. Agree transaction invocation /
stage mapping, NOT_STARTED evidence and post-commit disclosure, then bind actual
Auth writer hooks, remaining SQL/pool budgets and independent settlement authority.

JNP-CANCEL-01: proposed BFF deadline/receipt/application hooks and inventory are on
`feat/member1-jnp-deadline` for joint review. The user selected a 1000ms reserve
to correct the six-phase sum to 11000ms; 4000ms additional observation is not a
capacity-release deadline. Remaining: frozen Member 2/4 contracts, real authority/
SQL/transport budget bindings, trusted receiver correlation, complete pool catalog,
verified backend settlement, permit margin/fence and explicit environment approval.
No accepting composition or runtime unlock is implemented. [Proposal details](../api/member1-jnp-boundary-hooks-v1.md).

Latest PR #291 follow-up, based on `9d67439`: every custody adapter pool in the
22-group joint suite now authenticates directly as a separate restricted LOGIN.
Owner-switched BFF evidence is superseded. Positive completion, lease row-wait
expiry and failure/reconciliation paths all use that LOGIN, with explicit DDL,
ownership and unrelated-mutation permission negatives. Auth in this suite remains
owner-connected; PR #292 supplies separate E6 evidence. Joint deployed-role review,
deadline/restore-permit rules and all activation gates remain open.

Latest cancellation update: `PostgresAdmissionCustody` now implements isolated
durable operation/reference retention, atomic disabling/deletion/lease acquisition
and conditional completion. This supersedes earlier synthetic-only cancellation
storage entries. The new joint suite exercises actual Auth and PostgreSQL; fixture
authority/restore and fault injection remain explicit. Runtime is still default-deny.
Remaining deployment review: restricted roles, authorized provisioner/worker,
measured aggregate budgets and ingress deadlines, CA ownership and independently
protected restore. General login custody and browser delivery remain pending.
See [current contract](../api/member1-durable-admission-custody-v1.md).

Updated: 8 December 2026, Asia/Colombo. Deadline: 20 December 2026,
**12 calendar days away**. No percentage completion is claimed.

Current cancellation milestone: isolated adapter, immutable invocation handoff and
explicit CANCEL_ADMISSION → scoped CANCEL_LOGIN mapping are implemented on
`feat/member1-bff-admission-cancellation`, baseline `752005d`. This supersedes
older pending-adapter entries below. Runtime still selects default-denying ports.
Remaining: joint interface review; verified worker/grant provisioning and signer;
numeric budgets/CA/gateway ingress; durable BFF custody/fencing/worker and protected
restore authority; browser/payload proof and delivery. No activation or retirement
is approved. See [current mapping](../api/member1-admission-fence-review-v1.md#cancellation-adapter-follow-up--8-december-2026).

## Ordered milestones

1. **7–8 December:** verify setup and locked installations; finish Marketplace
   browse/detail/workspace preview, shared theme, separate Admin shell, local QA,
   trackers and review PR. Independent of Auth. Local implementation/checks now
   passed; [foundation PR #270](https://github.com/isuru6106/GigzLK/pull/270) is
   published and both hosted CI jobs passed. Next priority is the separate
   minimum BFF candidate/contract review **before further mock screens**.
   [BFF PR #272](https://github.com/isuru6106/GigzLK/pull/272) was merged by
   `isuru6106` into the foundation branch, with hosted jobs passed at `6ef0c8e`.
   PR #270 has since merged to main at `1d1fc23`. Current follow-up is the proposed
   pre-admission split on `feat/member1-bff-pre-admission`, base `84ba403`. It does not enable live
   login. [Member 2 reply](https://github.com/isuru6106/GigzLK/pull/266#issuecomment-7481418547)
   requests the pre-admission/wire/authority and joint security decisions.
   Proposed pre-admission follow-up: [PR #275](https://github.com/isuru6106/GigzLK/pull/275),
   implementation `3a47200`; production ports remain default-denying.
   PR #275 is now merged. Current isolated fence-mapping follow-up starts from
   Auth PR #280/main `a27a51f` on `feat/member1-admission-fence-recovery`.
2. **9–11 December:** close minimum BFF review gates first; then
   profile/application/offer/contract mock screens and reviewed
   registration/verification UI. Maintain clear
   synthetic labels and disabled live actions. Use contracts already in source.
3. **12–14 December:** integrate available reviewed Marketplace/Auth interfaces
   only after gates close; minimum explicit login/session lookup/logout only.
   Independently build ordinary attendance/completion notes, Payment, chat and
   participant dispute mock states. No uploads, QR/GPS or automatic refresh.
4. **15–17 December:** rehearse the smallest available end-to-end journey;
   responsive/accessibility and conflict/uncertain-outcome checks; Admin MVP
   against authorised field allowlists if available.
5. **18 December:** feature freeze, rehearsal, bug fixes.
6. **19 December:** final checks, setup evidence and contingency rehearsal.
7. **20 December:** demo-ready build; disclose implemented, synthetic and pending.

## Integration blockers and next concrete actions

| Blocker | Responsible member | Next action |
|---|---|---|
| Candidate recovery mapping awaiting joint review | Members 1/2/4 | Review Auth PR #280 source and BFF exact-scope/local-disable/conditional-completion mapping; passing isolated models do not enable transport/storage |
| Browser Auth delivery remains proposed | Members 1/2/4 | Agree continuity across tabs/reload, credential-payload binding, delayed cookie ordering, recovery-worker grants, encryption/key/restore lifecycle and retention budgets before enabling BFF |
| Isolated Auth login/admission/reference methods lack transports | Member 2 | Supply reviewed wire/Date serialization, namespace/reservation/consumption and historical/cancellation interfaces, plus separately scoped authority; preserve original associations under uncertainty |
| Retained admission fence deployment/grants/capacity/restore | Members 2/4; BFF review Member 1 | Confirm compatible migration/writers, independent worker issuer/proof/freshness/revocation, canonical scope echoes, explicit per-caller/global limits and reserved headroom/timeouts. Exhaustion stays pending; no cleanup/release shortcut or restored-copy guarantee |
| BFF durable custody, worker and delivery not implemented | Member 1 after Members 2/4 review | Review candidate ports and `docs/api/marketplace-bff-session-reference-inventory-v1.md`; agree real schema/keys/grants/retention/restore and prove atomicity on disposable resources before accepting adapters |
| Marketplace production business routes disabled | Member 2 | Confirm reviewed source contracts plus current authority and routing for one demo journey |
| Operations live routes denied | Member 3 | Confirm authorised routes, action schemas, version binding and original-operation uncertainty recovery |
| Payment/chat/notification/reviews not integrated | Member 3 | Select smallest reviewed read/send contracts with runtime evidence; distinguish durable acceptance from delivery |
| Dispute browser schemas/authority pending | Member 4; financial and notification sides Member 3 | Confirm participant/Admin response allowlists, per-command actions and original-operation status lookup |
| ML recommendation paths proposed | Members 2/4 | Agree authorised source projection, visibility, freshness and response schema; keep original fixture adapter until then |

No blocker permits bypassing the BFF, private service access from a browser,
automatic replacement of uncertain operations or treating an anonymous context
as authentication. Unknown permissions deny access.

## Demo fallback and deferred scope

Fallback: local production builds of both apps; searchable sample job details,
disconnected Worker/Publisher workspaces, original synthetic ML fixture preview,
Admin review shell. Clearly state that no account/application/payment executes.
Expand mock flows independently while integration owners resolve gates.

Deferred: transparent refresh, complex chat reconnect/read receipts/attachments,
QR/GPS attendance, evidence uploads, emergency replacement automation, real
provider payouts and validated ML payment predictions. Reassess daily against
verified runtime evidence; reduce scope before sacrificing security gates.
