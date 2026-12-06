# Member 3 — Remaining Tasks

Dispute implementation belongs to Member 4 and is excluded.
Tick a task only when its stated work is completed and verified.
Update this checklist in each relevant feature PR.

See the [December 20 delivery plan](member3-december-delivery-plan.md) for the order of work and demo acceptance checks.

## Current task — Scheduling principal scope

- [x] Commit the principal-scope helper and tests; local suite: 59 passed.
- [x] Push the branch and create a PR.
- [ ] Complete review and required CI checks.
- [x] Merge the PR and update local main.
- [ ] Review scope encoding and identity namespaces with Member 2.
- [ ] Define compatibility rules for existing stored caller IDs.
- [x] Derive caller scope from verified service/account identities.
- [x] Reject caller-supplied identity substitution.
- [x] Test stable-principal retries and service/account isolation through the application boundary using synthetic adapters; 72 tests passed.
- [ ] Test refreshed-session retries with the reviewed live authentication adapter.

## Scheduling authorization and integration

- [x] Implement explicit Java Auth-session and Contract-assignment outbound clients with audience-specific fresh assertions and bounded strict HTTP handling; local Maven verify passed 243 tests, including 72 new cases. Isolated verification only.
- [x] Add an isolated Java-to-Auth/Contract rehearsal using real HTTP and PostgreSQL session/replay persistence, temporary keys and a fixture-only resource whitelist.
- [x] Implement an explicit single-request schedule-list authorization adapter with fresh Auth/Contract checks, participant/binding validation and default-denying inbound/read-policy ports; runtime remains denied.
- [ ] Agree and implement live inbound calling-service/delegation verification and schedule-read policy before mounting the adapter.
- [ ] Register reviewed Operations public keys and verify live receiver configuration and approved resource policy.
- [ ] Agree calling-service credentials, audience and operation scopes.
- [ ] Implement the reviewed service-authentication adapter.
- [ ] Implement delegated user/session validation and revocation checks.
- [ ] Implement authoritative assignment/contract lookup.
- [ ] Agree explicit schedule-creation permissions.
- [ ] Agree eligible contract lifecycle states.
- [ ] Bind assignment, contract, participants and revision consistently.
- [ ] Agree freshness and unavailable-dependency behavior.
- [ ] Agree lifecycle/revision changes during saved-result replay.
- [ ] Implement actual-schedule disclosure authorization.
- [ ] Resolve or explicitly agree remaining authorization-change races.
- [ ] Test expired/revoked sessions and wrong audiences with the real adapters.
- [ ] Complete cross-service authorization tests before enabling business routes.

## Scheduling workflows

- [ ] Create schedules from authoritative accepted contracts.
- [x] Implement and verify isolated rescheduling with durable retries and default-denial authorization. Local Maven verify passed 117 tests, including 10 rescheduling cases.
- [ ] Review rescheduling lifecycle and overlap policy, then integrate live authorization.
- [x] Implement isolated schedule cancellation with durable retries and default-denial authorization.
- [x] Verify isolated cancellation on PostgreSQL with Flyway V3. Local Maven verify passed 107 tests, including 10 cancellation cases, with no failures, errors or skips.
- [ ] Review cancellation lifecycle and replay policy, then integrate live authorization.
- [x] Draft the [Operations assignment revision proposal](../api/scheduling-assignment-revisions-v1.md).
- [ ] Review the authoritative revision interface, lifecycle, freshness, and replay rules with the assignment owner.
- [ ] Implement contract revision/change handling.
- [ ] Agree overlap and worker-conflict rules.
- [ ] Implement race-safe conflict enforcement across distinct request IDs.
- [x] Implement isolated assignment/window schedule listing with default-denial authorization; 97 tests passed.
- [ ] Integrate reviewed live listing authorization and calendar HTTP/frontend contracts.
- [ ] Agree location/map data with Member 1.
- [ ] Integrate calendar and schedule actions with the frontend.
- [x] Implement configurable reminder candidate storage and due lookup.
- [x] Verify reminder time-zone handling, duplicate suppression and schedule-change eligibility. Local Maven verify passed 122 tests, including five reminder cases.
- [x] Implement and verify opt-in automatic candidate materialization. Local Maven verify passed 128 tests, including six new materialization cases.
- [x] Implement and verify durable reminder claims with leases and stale-token rejection. Local Maven verify passed 133 tests, including five new claim cases.
- [x] Draft the [schedule reminder delivery handoff proposal](../api/schedule-reminder-delivery-handoff-v1.md).
- [ ] Review reminder recipient authority, preferences, handoff outcomes, and retention.
- [ ] Integrate reminder delivery with Notification.
- [ ] Implement time-to-leave support or record a reviewed scope decision.

## Work submission and completion

- [ ] Agree ownership and contracts with Member 2.
- [x] Verify isolated work submission and publisher approval. Local Maven verify passed 165 tests, including five work-completion cases.
- [ ] Implement authorized work submission.
- [ ] Implement secure completion evidence.
- [ ] Implement revision/resubmission workflow.
- [ ] Implement trusted publisher approval.
- [ ] Publish durable completion/approval events where required.
- [x] Verify isolated approved completion lookup by submission, assignment, worker, and publisher. Local Maven verify passed 170 tests, including five lookup cases.
- [x] Verify the fixture-backed completion-to-Payment rehearsal. Local run passed 171 Operations tests and 26 Payment integration tests.
- [ ] Connect reviewed completion authority to Payment eligibility.
- [ ] Test duplicate, rejected and concurrent approval attempts.
- [ ] Complete frontend and end-to-end integration.

## Attendance

- [ ] Agree assignment-bound check-in/out rules.
- [x] Implement and verify isolated attendance check-in and check-out with default-denial authorization. Local Maven verify passed 138 tests, including five attendance cases.
- [ ] Integrate reviewed live attendance authorization and lifecycle policy.
- [x] Implement and verify isolated worker attendance history with default-denial authorization. Local Maven verify passed 143 tests, including five history cases.
- [ ] Review live attendance history access for workers, publishers, and administrators.
- [x] Draft the [attendance evidence contract proposal](../api/attendance-evidence-v1.md).
- [ ] Agree QR/GPS evidence requirements.
- [x] Implement and verify isolated proof consumption and replay protection. Local Maven verify passed 154 tests, including five new replay cases.
- [ ] Integrate reviewed evidence issuers, verification, recovery policy, and legacy cutover.
- [ ] Implement location consent and data minimization.
- [x] Implement and verify an isolated arrival and grace evaluator with explicit timing inputs. Local Maven verify passed 149 tests, including six timing cases.
- [ ] Agree production timing values, attendance enforcement, and the evidence required for no-show escalation.
- [ ] Test timezone and boundary cases.
- [x] Store attendance outbox events atomically with new transitions. Local Maven verify passed 155 tests.
- [x] Verify isolated attendance outbox publication with leased retries and a test transport. Local Maven verify passed 160 tests, including five publication cases.
- [ ] Publish durable attendance events through a reviewed live broker contract.
- [ ] Integrate scheduling and emergency workflows.
- [ ] Test authorization, duplicates and fraud/edge cases.
- [ ] Complete frontend and end-to-end integration.

## Emergency replacement

- [ ] Agree evidence-based late/no-show detection.
- [ ] Implement grace period and worker response prompt.
- [ ] Implement publisher alerts.
- [ ] Implement authorized replacement requests.
- [ ] Agree opt-in availability and travel-distance contracts.
- [ ] Agree minimum payment and incentive rules.
- [ ] Integrate matching with Member 4.
- [ ] Implement urgent offers and explicit worker acceptance.
- [ ] Implement race-safe final assignment confirmation.
- [ ] Agree genuine-emergency handling and consequences.
- [ ] Add audit records and integration tests.

## Payment

- [ ] Integrate live session and assignment permissions.
- [ ] Integrate authoritative work-completion checks.
- [ ] Reauthorize financial retries.
- [ ] Implement trusted contract-bound payment creation.
- [ ] Implement verified funding callbacks.
- [ ] Test callback signatures and duplicate events.
- [ ] Integrate provider sandbox funding and payout.
- [ ] Implement uncertain-result reconciliation.
- [ ] Obtain explicit team agreement if provider scope stays simulator-only.
- [ ] Implement refunds and financial cancellation.
- [ ] Implement refund/reversal accounting.
- [ ] Implement worker withdrawal requests.
- [ ] Implement authorized payout history.
- [ ] Implement receipts and invoices.
- [ ] Implement milestone payments or record a reviewed scope decision.
- [ ] Implement authorized user/admin financial history and reports.
- [ ] Complete frontend and cross-service financial tests.

## Ledger and audit

- [ ] Account for actual settlement.
- [ ] Link jobs, assignments, publishers, workers and transactions through reviewed contracts.
- [ ] Implement authorized administrator audit queries.
- [ ] Implement reconciliation and reporting.
- [ ] Verify complete accounting for refunds and reversals.

## Notifications

- [ ] Integrate live internal service authentication.
- [ ] Enforce operation scopes and intended audiences.
- [ ] Complete authenticated submission/status/by-request/cancellation routes.
- [ ] Complete production key-ring configuration.
- [ ] Document and test key rotation.
- [ ] Agree verification-page URLs and Auth handoff.
- [ ] Integrate real email delivery or obtain reviewed simulator-only scope.
- [ ] Implement marketplace event consumers.
- [ ] Implement Payment event consumers.
- [ ] Implement Operations event consumers.
- [ ] Test consumer deduplication and failure handling.
- [ ] Implement authorized in-app notification listing.
- [ ] Implement read/unread state.
- [ ] Implement push notifications where agreed.
- [ ] Complete machine-readable API/event contracts.
- [ ] Verify remaining Notification CI and operational documentation.

## Chat and files

- [x] Add Chat CI for locked install, build, PostgreSQL/HTTP tests, rehearsal and runtime audit; commands verified locally.
- [x] Verify the hosted Chat CI run; PR #216 passed and merged.
- [x] Package Chat with a non-root Docker image, safe configuration example and isolated startup/outage recovery smoke test.
- [x] Verify an isolated two-panel browser text-chat demo with polling, safe text rendering and original-request retry after reload; local HTTP and Chrome checks passed.

- [ ] Agree job/assignment conversation boundaries.
- [x] Verify isolated NestJS Chat storage, participant checks, duplicate-send protection and paginated history with PostgreSQL.
- [x] Implement isolated persistent text messages in PostgreSQL; live assignment integration remains pending.
- [ ] Integrate reviewed live membership authorization.
- [x] Verify internal Chat HTTP send and polling history with request-local test authority and PostgreSQL.
- [x] Implement and test isolated cursor-based message pagination; the demo drains pages while polling.
- [ ] Implement authenticated real-time delivery.
- [ ] Implement reconnect handling.
- [ ] Implement read receipts and typing indicators.
- [ ] Implement secure image/file uploads.
- [ ] Enforce file size and content validation.
- [ ] Implement authorized downloads and signed access.
- [ ] Implement off-platform contact/payment warnings.
- [ ] Integrate reviewed moderation and escalation.
- [ ] Add moderation audit records.
- [ ] Publish message-notification events.
- [x] Verify the two-participant Chat HTTP rehearsal with PostgreSQL, duplicate recovery and outsider denial.
- [ ] Complete access, failure and frontend integration tests.

## Reviews and reputation

- [ ] Agree post-work review eligibility.
- [ ] Implement authorized ratings/reviews.
- [ ] Prevent duplicate reviews.
- [ ] Implement moderation.
- [ ] Implement transparent completion/reliability metrics.
- [ ] Publish reputation events.
- [ ] Agree fair badge rules for new workers.
- [ ] Integrate Member 4 sentiment/risk outputs.
- [ ] Integrate Member 1 review/reputation displays.
- [ ] Complete authorization and integration tests.

## Delivery and final integration

- [ ] Link real tracking Issues and PRs to remaining milestones.
- [ ] Complete service API/event documentation.
- [ ] Verify required domain CI pipelines.
- [ ] Complete service Dockerfiles and safe environment examples.
- [ ] Verify Compose startup and runtime probes with Member 4.
- [ ] Complete deployment/secrets configuration.
- [ ] Add useful metrics and safe logs.
- [ ] Verify relevant rate limits and file/security controls.
- [ ] Run failure and load tests where required.
- [ ] Complete Member 1 frontend integration.
- [ ] Test contract → schedule → attendance → completion → approval → release.
- [ ] Complete a documented end-to-end demonstration.
- [ ] Update remaining-task checkboxes after each reviewed merge.
