# Member 3 delivery plan for December 20, 2026

Updated December 4, 2026. Target is one reproducible, authorized demo
of the worker-to-payment flow. The remaining-task checklist remains
the full inventory. Work below the cut line stays visible until the
team agrees what ships.

## Priority and dates

| Dates | Priority | Exit condition |
| --- | --- | --- |
| Dec 4–6 | P0 · Runtime baseline and decisions | Record startup and test results for PostgreSQL, Redis, Kafka, Auth, Gateway, Operations, Payment, and Notification. Confirm the frontend entry point, assignment owner and interface, completion authority, and sandbox or simulator decision. Document startup commands and fixture ownership. |
| Dec 7–12 | P0 · Assignment through completion | An authenticated worker can access an accepted assignment, view its schedule, record attendance, and submit work. The authorized publisher can approve the submission. Cover cross-account denial, wrong lifecycle state, and duplicate or concurrent approval. |
| Dec 13–16 | P0 · Payment and Notification | Release a funded and approved fixture once, verify the 10% commission and balanced ledger, and show a reviewed notification path. Check that premature release and duplicate retries fail safely. Verify the chosen provider mode and label any simulation. |
| Dec 17–19 | P0 · Integration and rehearsal | Reproduce the flow on the agreed demo stack from documented setup, including migrations, health checks, required CI, frontend handoff, secret configuration, restart/retry behavior, and a dry run with a second operator. Fix release blockers before adding scope. |
| Dec 20 | P0 · Delivery | Run the documented demonstration, capture evidence, and record every accepted limitation and remaining item. |

## Decisions needed by December 6

| Dependency | Evidence or decision needed |
| --- | --- |
| Assignment owner and Member 2 | Confirm the authoritative assignment endpoint or fixture boundary, eligible lifecycle state, worker and publisher bindings, and approved service/session authorization for each exposed operation. |
| Work completion and Payment | Agree who can submit and approve work and how Payment verifies that authority. Confirm sandbox provider access or explicitly approve simulator-only funding, release and payout for the demo. |
| Member 1 frontend | Supply the repo or build, startup steps, and the screens needed for sign-in, assignment, attendance, submission, approval and payment status. |
| Runtime and Notification | Agree host versus container startup for each service, the demo environment and secrets, and one Notification path with the corresponding Auth or Operations contract. |

If a critical contract is still open on December 7, record its owner
and impact. Request a team decision on a clearly labelled
fixture-backed demo and keep affected live routes denied. A missing
authority is a blocker for live integration.

## December 4 baseline

Local main was fast-forwarded to `ec422f2`, which includes attendance
publication PR #164. PostgreSQL and Kafka reported healthy on the local
Docker host. The Operations JAR from the verified attendance
publication commit started against the local Operations test database.
Liveness and database readiness both returned HTTP 200. Redis was
absent from the local container list. Joint application startup and a
frontend run still need verification.

Latest observed main-branch workflow results were successful. These
path-filtered runs cover different commits and do not replace a
cross-service demo.

| Workflow | Verified run |
| --- | --- |
| Operations | [368004e](https://github.com/isuru6106/GigzLK/actions/runs/47285175541) |
| Payment | [4e8aba0](https://github.com/isuru6106/GigzLK/actions/runs/45200052390) |
| Notification | [356cf8b](https://github.com/isuru6106/GigzLK/actions/runs/46414543978) |
| Auth | [9bdc89b](https://github.com/isuru6106/GigzLK/actions/runs/47285136093) |
| Gateway | [cb51895](https://github.com/isuru6106/GigzLK/actions/runs/44485423889) |
| Shared Compose | [663808f](https://github.com/isuru6106/GigzLK/actions/runs/47073152103) |

See the [runtime inventory](member4-runtime-inventory.md) for packaging
and image-scan findings. Operations, Payment and Notification lack
tracked Dockerfiles. This repository lacks a tracked frontend package
manifest. Confirm the demo environment and packaging scope with the
owners before choosing a deployment path.


## December 4 joint startup check

Verified on local main `8f0a754`, which contains the [delivery plan
merge](https://github.com/isuru6106/GigzLK/pull/168) and [Payment and
Notification startup fix](https://github.com/isuru6106/GigzLK/pull/171).
PostgreSQL, Redis and Kafka were healthy throughout the check.

| Service | Local joint-session evidence |
| --- | --- |
| Operations | The built JAR used the existing Operations test database. Liveness and database readiness returned HTTP 200 before and after the Auth smoke. |
| Payment | `npm run start:prod` used the existing Payment test configuration. Liveness and database readiness returned HTTP 200 before and after the Auth smoke. |
| Notification | `npm run start:prod` used the existing Notification test configuration. Liveness returned HTTP 200 before and after the Auth smoke. Message delivery remains unverified. |
| Auth | The [repository smoke script](../../services/auth/ci-smoke.sh) ran with disposable PostgreSQL while all three host services stayed up. Liveness returned HTTP 200. Readiness returned HTTP 503 before migration, HTTP 200 after all 11 migrations, HTTP 503 during a database stop, and HTTP 200 after restart. |

This run verifies concurrent startup, individual health probes and Auth
database recovery. The temporary processes and Auth smoke resources
were stopped after verification. The existing Auth database was left
untouched. Shared Auth startup still needs its local database URL file
and migrations. Live Gateway-to-Auth, the frontend entry point,
assignment and session authority, Notification delivery, and the
worker-to-payment flow still require separate verification.

## Fixture-backed completion-to-payment rehearsal

Run from the repository root on Windows with Java 21, Node 24, local
PostgreSQL on port 5433, Payment dependencies and generated Prisma
client, the local Docker environment file, and Payment's local test
environment file.

```powershell
.\infrastructure\member3\completion-payment-rehearsal.ps1
```

Operations runs Maven verify and exports a temporary synthetic result
from the approved-completion lookup. The three tested outcomes are
pending work, a different worker on the same assignment, and the
correct approved submission. The runner passes the file to the Payment
repository integration suite and removes it afterward.

Payment exercises its real approval service, release service, and
PostgreSQL journal using test-only session, assignment, and completion
adapters. It checks that pending or mismatched completion blocks
approval and early release. It then verifies a single release and a
balanced journal for LKR 10,000.00, including LKR 1,000.00 commission
and LKR 9,000.00 worker payable.

This rehearsal uses synthetic identities, a funded test record and a
temporary Payment test schema. The fixture is a test bridge between
processes. The run does not establish live assignment, session, or
completion transport, and sends no funds. The authorized product
workflow, frontend, and Notification delivery remain open.
## Scope behind the demo flow

- **P1 if required for acceptance.** Reminder delivery, live attendance
  events, attendance proof or timing rules, scheduling overlap and
  revision enforcement, richer Notification delivery, payment
  reconciliation and authorized status views.
- **Team decision required before deferral.** Emergency replacement,
  chat and files, reviews, time-to-leave, and broader financial and
  reporting workflows such as refunds, withdrawals and receipts. Raise
  any rubric-required item into P0 and replan instead of dropping it.

The [Member 3 remaining-task checklist](member3-remaining-tasks.md)
tracks implementation details and unresolved items.