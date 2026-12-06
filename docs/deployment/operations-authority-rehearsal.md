# Operations Java-to-Auth/Contract rehearsal

This is an isolated cross-service verification of the outbound Java clients
introduced in PR #240. It mounts the real Auth application and Contract HTTP
lookup module with disposable PostgreSQL, real signature verification, Auth
session persistence and both receivers' replay storage.

## Run

From the repository root, with Docker running, Node 24 and Java 21 available:

```powershell
node infrastructure/member3/operations-authority-rehearsal.cjs
```

The same command works on Linux. The runner uses the committed npm lockfiles,
installs/builds Auth and Contract, applies their migrations to separate fresh
databases, and invokes the Operations Maven wrapper with
`-Dtest=AuthorityRehearsalIT test`. Dependency installation and Docker image
retrieval need network access on an uncached machine.

After a successful locked install, a local rerun may use
`node infrastructure/member3/operations-authority-rehearsal.cjs --reuse-dependencies`
to skip npm installation. It still rebuilds both services and creates/migrates
fresh databases. CI uses the default clean-install command.

The IT class is deliberately excluded by ordinary Surefire naming conventions.
Run it through this runner; it requires the generated fixture rather than
local/live configuration. No Operations database is required for this check.
The existing Operations CI continues to run its separate full regression suite.

## Checks

- Java-generated signatures and fresh assertions are accepted by both real
  receivers. Returned account/session and assignment/contract bindings match
  the fixtures persisted by their owning services.
- The request-bound schedule-list adapter composes those real lookups with an
  explicitly synthetic inbound verifier, accepting read policy and schedule
  repository. A fresh listing attempt is denied before schedule lookup after
  the persisted Auth session is revoked. No live BFF permission is inferred.
- Concurrent reuse of one Java assertion admits exactly one request. Reuse
  remains rejected after both receiver applications and their adapters are
  recreated against the same databases. Fresh assertions still succeed.
- Auth and Contract reject each other's assertion audiences. A separately
  registered fixture service without a session-check grant is denied by Auth.
- An explicit fixture whitelist denies lookup of an existing ungranted
  assignment. An authorized lookup for a nonexistent assignment returns the
  separate missing result.
- A token accepted earlier becomes invalid after its Auth session is revoked
  in PostgreSQL. Both receivers have durable replay receipts.

## Isolation and cleanup

The runner creates one uniquely named PostgreSQL container with a dynamically
assigned loopback port and a generated test password. It does not read the
shared Docker `.env`, change existing credentials or use shared databases.
The database role is a fixture/migration role, not proof of production
least-privilege database permissions.

Temporary service/user keys, trust registration and the credential-bearing
fixture file live only in a generated OS temporary directory. Child-process
configuration points exclusively at the two disposable databases. The host's
loopback-only test-control endpoint uses a generated capability to restart
receivers, revoke the fixture session and verify replay persistence. It is
separate from business applications and never added to their source modules.

Normal success/failure cleanup stops the fixture hosts, removes only the
generated container and its anonymous volume, and removes the generated
temporary directory. A forced process termination or machine failure can leave
those resources behind; inspect and remove only that run's generated resources.
Never share temporary fixture files or raw test reports containing credentials.
The runner prints stage names and allowlisted test summaries rather than raw
dependency-tool output.

## Verification boundary

The account, accepted offers, participant identities and assignment whitelist
are synthetic. Contract records and validates acceptance using its real
application service, but the accepted-offer source is a fixture. This check
does not exercise browser login, a production resource policy, Gateway/BFF
routing, real public-key registration or delegated inbound Operations requests.

It establishes Java/Node protocol compatibility and receiver persistence
behavior for these fixtures. It does not establish funding, operational
readiness, action permissions, cancellation/reassignment policy, authorization
freshness or atomic authorization through an Operations mutation.

Operations business routes remain denied. Reviewed live configuration,
resource/action policy and mutation-race coordination remain required before
enabling them. The dedicated Operations authority rehearsal workflow runs this
check for changes to the clients, either receiver or the runner.

Local verification on December 6, 2026 passed from clean locked installs:
all five original check groups completed in AuthorityRehearsalIT (one integration
scenario, zero failures/errors/skips), and normal cleanup succeeded. Runner
syntax, workflow YAML parsing and git diff --check also passed. Hosted CI
verification is pending for this milestone.

The later schedule-read milestone adds a sixth check group for the adapter
composition described above. The schedule repository and inbound/read policy
remain test doubles; no Operations database or live read grant is introduced.
That extended local rehearsal passed all six groups on December 6 using
`--reuse-dependencies`, rebuilding both receivers against fresh disposable
databases. The separate Operations suite passed 283 tests. Hosted CI for the
extension remains pending.
