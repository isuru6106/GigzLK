# Phase 1 verification — 11 December 2026

Branch feat/member4-live-infra-and-domain-wiring, baseline e274f19 (merged #304/#305).
Implementation reuses existing PostgreSQL domain services and migrations. This is a
Draft transport foundation; production/shared accepting authority is not enabled.

## Commands and observations

| Command / suite | Result |
|---|---|
| Learning `npm test` | 49 passed, including 3 new HTTP/schema cases; owned PostgreSQL |
| Crew `npm test` | 44 passed, including 3 new HTTP/schema cases; owned PostgreSQL |
| Both services `npm run build`, `npm run typecheck`, `npm run lint`, `npm ls --depth=0` | Passed |
| Dispute Java21 `mvnw.cmd -q package` | 111 unit/security/controller tests passed; executable JAR built |
| Dispute `mvnw.cmd -q -Dtest=*IT test` | 94 passed in10 suites; fresh restricted runtime/migrator connections |
| ML `python -m pytest -q -p no:cacheprovider` | 607 passed |
| ML `python -m pip check`, source compile | Passed; no broken requirements |
| Generated schema export and JSON parsing | Passed |
| Diff checks | Checked before commit |

Node24.15.0, Java21.0.11 and PostgreSQL17.12; Python3.13 existing interpreter used
read-only with bytecode/cache writes disabled. All code/test outputs were directed to
the new isolated worktree or owned OS-temp paths. No shared services were started.
New loopback PostgreSQL clusters were created specifically for this task, stopped
and retained, without deleting/resetting shared databases. Learning and Crew tests
create unique schemas in separate gigzlk_learning_test/gigzlk_crew_test databases;
Dispute has its own gigzlk_dispute_test with separate non-owner runtime/migrator LOGINs.
Synthetic allowing authority appears only in explicit test compositions. Normal
modules and the Dispute security chain remain denying.

New HTTP tests verify default denial before storage despite caller-supplied bearer/
actor fields; strict schemas and unsafe input rejection; real PostgreSQL concurrent
identical requests, single durable record, changed-binding conflict and no-store.
Existing suites cover enrollment/progress, assessments, badges/media, crew consent,
capacity, assignment/reconciliation, batch reads and lost-ACK recovery. Dispute adds
proof denial, exact DTO fields, canonical UUID/decimal version validation, precision-
safe response encoding and mounted-controller/default-deny checks under persistence.
No synthetic test establishes live Auth, provider, worker eligibility or ML accuracy.

Earlier verification attempts: lint tooling8.20.0 was rejected by npm's TypeScript5.9
peer check; compatible8.46.4 installed without force/legacy overrides. A local harness
module-entry error and Windows Maven quoting error were corrected. An assertion's
wildcard-map type caused Java test compilation failure, then was fixed and rerun.
An early schema export raced the second build and failed; after both builds it passed.
These are not counted as successful checks. Assertions/gates were not weakened.

## Deliberately unavailable verification

Docker is not installed at the checked host location. Shared Compose startup, live
Redis/Kafka delivery, pgvector extension/model-loading and distributed BFF/Auth/Ingress
acceptance were not run and are not claimed. Existing E5 revision/dimensions and
isolated vector Compose files are exported as repository evidence only. No production
credentials, new topics, service grants, object-store activation or JNP unlock is added.
Java has no separate configured lint plugin; compilation/tests/package were run.
Learning/Crew lint targets the new HTTP boundary/controller/entry files, not a retrofit
of older internal code. Full TypeScript compilation covers all source.

See [route/event handoff](member4-phase1-http-v1.md) for exact paths, schemas, pending
identity/assignment/disclosure/event contracts and limitations (including binary media
and Dispute evidence uploads). Production readiness and successful live business
transport acceptance remain blocked; final PR must stay Draft pending joint review.

Final owned PostgreSQL evidence directory: `member4-domain-http-Xgq7E5` in OS temp; cluster stopped. All listed final suites have zero failures/errors/skips. The earlier92-case integration run predated the two new transport ITs; it is not counted twice. One additional pre-final run failed Java test compilation before execution, fixed before the final run.
