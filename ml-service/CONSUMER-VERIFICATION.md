# Observed Member 4 consumer verification

12 December 2026, isolated feature worktree based on `9be12fc` (merged #305-#310).
All data/text/authority values in consumer and domain tests are synthetic fixtures.
No shared infrastructure or live integration acceptance, model accuracy, fair-pay
estimate, sandbox payment acceptance or production readiness is asserted.

| Check executed | Result |
|---|---|
| `python -m pytest tests -q -p no:cacheprovider` from ml-service | 638 passed (607 existing +31 consumer unit/contract) |
| `python -m pytest consumer_checks -q -p no:cacheprovider` with owned manifest | 24 real PostgreSQL/pgvector/Kafka/pinned-model cases passed; 31 unit/contract cases are included in the 638 above |
| Learning `npm test` with fresh loopback gigzlk_learning_test | 49 passed, 0 skipped; includes real PostgreSQL |
| Crew `npm test` with fresh loopback gigzlk_crew_test | 44 passed, 0 skipped; includes real PostgreSQL |
| Learning and Crew `npm run typecheck`, `npm run lint` | Both passed; test command builds each service |
| Dispute Java21 `mvnw.cmd -q package` | 111 unit/security/controller passed; executable JAR built |
| Dispute `mvnw.cmd -q -Dtest=*IT test` | 94 PostgreSQL passed in10 suites; separate restricted migrator/runtime roles |
| Consumer Ruff scoped E4/E7/E9/F/I/UP and format check | Passed, 10 Python files |
| Consumer mypy `--follow-imports=skip --ignore-missing-imports --check-untyped-defs` | Passed, 5 source files; dependency internals excluded, not strict whole-repository typing |
| Python AST/build parse and candidate JSON parse | Passed |
| ML runtime Docker image build and isolated smoke | Passed; non-root healthy startup, no Kafka SDK and consumer default-denial verified |
| Core and vector/consumer Python `pip check` | Both passed |
| `git diff --check` | Passed |

These counts cover different suites; do not sum overlapping test evidence into
model accuracy. The existing fixed-port synthetic vector scripts were not rerun
against shared development databases; the new real-vector tests use a fresh
nonce-owned cluster and restricted LOGINs instead. No peer service, shared
Compose, CI, runtime configuration or JNP source was changed.

Consumer cases include exact merged Job reference decoding, schema/key/producer
rejection, duplicate JSON/oversize/invalid values, mutable-principal substitution,
expiry, invalid assertion returns, no-dependency default-denial, current private
review policy, unknown language/missing risk data, fair-pay abstention, immutable
results, admission/claim rebinding rejection against persisted identity, failure rewind/no ACK, concurrent duplicate intake, changed-identity
conflict, real Kafka commit/replay, pinned E5 upsert and vector normalization,
source-version supersession/lag, ownership-transfer denial, deleted-source
non-resurrection, stale/reclaimed lease denial, observed row-lock-wait revocation,
result-write lease expiry/rollback, retained terminal state after simulated lost
COMMIT acknowledgement, explicit lock-budget rollback and restricted-role inability
to enable the database gate or alter retained capacity.

## Reproduce consumer checks without shared infrastructure

Use Python3.13 and the existing core/vector requirements plus optional consumers:

```powershell
# In ml-service, in a NEW local environment (do not overwrite another worktree).
python -m venv .venv-consumers
.venv-consumers/Scripts/python -m pip install -r requirements-vector-dev.txt -r requirements-consumers-dev.txt
$env:PYTHONDONTWRITEBYTECODE='1'
$env:HF_HUB_OFFLINE='1'
$env:TRANSFORMERS_OFFLINE='1'
# Cache the exact reviewed model independently before this offline check.
.venv-consumers/Scripts/python consumer_checks/start_owned.py
# Set this to the one manifest path printed by start_owned.py. It is outside Git,
# contains generated fixture credentials and must not be pasted into a report.
$env:MEMBER4_OWNED_FIXTURE='<printed manifest path>'
.venv-consumers/Scripts/python -m pytest consumer_checks -q -p no:cacheprovider
```

`start_owned.py` starts only fresh nonce-labelled loopback Kafka4.3.1 and
pgvector0.8.7/PostgreSQL17 containers, no Compose/shared volume operations.
The tests verify both ownership labels before creating isolated databases/roles.
Only explicit fixture code uses accepting authorities and plaintext loopback
Kafka. Each database uses a separate restricted ML LOGIN; runtime cannot provision
roles, change gate/capacity or delete retained inbox records. Database connection
budgets/leases/capacity and two model CPU threads are fixture values, not approved
production budgets. Private generated passwords, artifacts and local logs remain
outside tracked files. Use `python consumer_checks/stop_owned.py` with the same manifest after
verification: it verifies both exact nonce labels, stops only those two containers
and deletes no containers/volumes. Never stop/delete an existing shared resource.

## Corrections and limitations

Initial restricted-role execution exposed PostgreSQL's UPDATE requirement for row
locks. The fix grants only UPDATE(lock_token) on the control row, with regression
coverage denying enabled/capacity changes. The initial startup readiness helper
used an unsupported KafkaAdminClient option; it was removed. Subsequent real
broker tests passed.

Two cold-model runs exceeded the fixture's 60-second work lease and correctly
denied publication. The final test warms the pinned model **before** acquiring a
lease and then verifies real inference plus transactional vector publication.
This does not approve cold-start latency, resource capacity or production leases.
The lost-ACK case deliberately simulates losing an already-confirmed response;
it is not a destructive network-fault or multi-host failover experiment.

No approved real survey/profile/review datasets were supplied or evaluated. The
private exploratory payment run from earlier milestones produced no estimate or
accuracy metric. Model execution on synthetic text, heuristic outputs and passing
integration tests do not establish representative-data quality/performance.

Phase 2 remains blocked on reviewed authenticated source/consent/visibility and
producer contracts (especially Worker updates and private Reviews), approved pay
data, topic/ACL/retention/schema decisions, current permission/restore authority,
measured capacity/deadlines and joint activation sign-off. `runtime.start()` and
normal application wiring still deny. This historical evidence used
`DOMAIN_ATTACHMENT_READY=False`; the later [Step 4 candidate](../docs/deployment/member4-ml-step4-activation-v1.md)
arms only the code capability without satisfying those approvals or normal startup. No live
consumer, topic, financial dispatch or new HTTP route is enabled.

## PR #311 P2 withdrawal-precedence correction

The seven targeted PostgreSQL regressions first reproduced six withdrawal failures
and one passing non-withdrawal stale-snapshot control. After the fix all seven
pass: revision-1 embedding/sentiment caches are purged when an older queued event
resolves an authoritative revision-2 HIDDEN/DELETED snapshot; revision fences
advance without decreasing, deletion remains sticky, and duplicate/lost-ACK retry
cannot resurrect terminal work. A higher revision-3 fence is preserved during
withdrawal, while an ordinary stale visible snapshot preserves newer artifacts.
Purge, fence update and work settlement remain in the same authorized transaction.

Rerun evidence: full ML638 passed; PostgreSQL/pgvector/Kafka24 passed (including
pinned E5), mypy5 source files, Ruff lint/format10 Python files and diff checks
passed. No runtime gate, schema/migration or peer-service change. Other domain
build/test counts above remain the earlier implementation evidence, not reruns.
