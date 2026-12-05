# Contract acceptance foundation

Contract owns canonical assignment IDs and immutable accepted agreement versions
in its own PostgreSQL database. Import ContractModule.withOptions({ pool,
source, authority }) into a trusted host. The host owns pool lifecycle and
applies migrations/001_accepted_contract.sql before use.

Contracts.recordAcceptedOffer(serviceProof, offerId) first requires
RECORD_ACCEPTANCE permission for that offer, then independently resolves
accepted evidence from AcceptedOfferSource. The caller supplies no parties,
price or acceptance flag. The evidence source must authenticate Marketplace
and validate the exact accepted offer binding. Contract allocates contractId
and assignmentId and records one row per offer ID. Exact imports return the
same identifiers, and changed accepted evidence conflicts. Missing source or
permission authority must prevent import.

Contracts.assignment(serviceProof, assignmentId) requires READ_ASSIGNMENT
permission bound to the requested assignment before lookup. The result includes
assignmentId, contractId, offerId, publisherAccountId, workerAccountId,
state CONTRACT_ACCEPTED, revision 1, acceptedContractRevision 1 and immutable
terms containing job/application IDs and revisions, amount as an integer
minor-unit decimal string, currency LKR, offer terms and acceptance time.

This foundation records acceptance only. Funding, operational readiness,
completion, cancellation, amendments, reassignment, Chat membership and Review
eligibility need their respective authoritative interfaces. The record is
not evidence that work can begin or Payment can release funds.

Database triggers reject updates and deletes of accepted versions. Runtime
roles and administrative protections, event publication and deployment are
pending. The lookup-only HTTP adapter below is available; acceptance import
transport remains pending. Authority is required on exact
retries as well as initial calls. Cross-service revocation and permission
freshness must be agreed before live integration.

## Operations lookup transport

`ContractHttpModule.withOptions({ pool, authority })` exposes only
`GET /internal/v1/contracts/assignments/{assignmentId}`. The host must supply a
Contract PostgreSQL pool, apply migrations 001 and 002 once through its migration
process, and supply an `OperationsAssignmentAuthority`. No standalone bootstrap,
runtime environment loader, Gateway route or live Operations connection is
enabled by this module.

Construct `OperationsAssignmentAuthority(pool, trusted, allowResource)` with
`trusted = { issuer, subject, audience, keys: new Map([[kid, publicKey]]) }`.
Keys are public RSA KeyObjects of at least 2048 bits; private keys remain with
Operations. Missing/invalid trust configuration prevents construction.

Confirmed local claims:

| Claim | Value |
| --- | --- |
| iss | urn:gigzlk:local:service:operations |
| sub | urn:gigzlk:local:service:operations |
| aud | urn:gigzlk:local:contract |

Contract independently registers these keys and its own audience. An assertion
issued to Auth, or a delegated user access token, does not authorize Contract.
Send one `Authorization: Bearer <assertion>` header. Operations issues fresh
30-second RS256 assertions with `typ: gigzlk-service-assertion+jwt`, a registered
`kid` and a fresh 32-character lowercase hexadecimal `jti` for every attempt.
Validation retains the existing protocol's 60-second maximum lifetime and
5-second clock allowance. PostgreSQL stores consumed `(issuer, jti)` pairs
atomically; replay state survives process recreation. Storage failure prevents
lookup. No replay cleanup job is introduced; retain rows until a separately
reviewed cleanup policy accounts for clock allowance, delayed work and restore.

The adapter grants only `READ_ASSIGNMENT` for the exact GET path. It cannot
authorize `RECORD_ACCEPTANCE`. `allowResource(assignmentId)` is a required
asynchronous policy returning exactly true to allow that assignment. Configure
it to deny until Members 2/3 agree whether assignment-wide service scope is
appropriate or an additional resource restriction is needed. No implicit global
read grant or caller-supplied permission flag is provided.

HTTP identifiers use canonical lowercase UUID strings. Queries, encoded path
aliases and extra parameters are not alternate authorized operations. A 200
response contains exactly `assignmentId`, `contractId`, `workerAccountId`,
`publisherAccountId`, `state`, `revision`, `acceptedContractRevision`. Both
revisions are currently 1 and remain distinct. No accepted terms or payment
details are returned. Inconsistent required context produces 503.

| HTTP | Code | Meaning |
| --- | --- | --- |
| 400 | INVALID_ASSIGNMENT_ID | Malformed or noncanonical identifier |
| 401 | SERVICE_AUTH_INVALID | Invalid, expired or replayed service proof |
| 403 | SERVICE_ACCESS_DENIED | Verified service lacks operation/resource permission |
| 404 | ASSIGNMENT_NOT_FOUND | Authorized lookup found no assignment |
| 503 | CONTRACT_UNAVAILABLE | Replay, authorization or lookup state unavailable |

Matched lookup responses, including failures, use `Cache-Control: no-store`.
Dependency service-authentication failures are not invalid user sessions.
Operations must prevent dependent mutations when required context is missing,
inconsistent or unavailable. Retries need a new assertion; a lost response may
already have consumed its original assertion.

`CONTRACT_ACCEPTED` establishes acceptance only. Funding, readiness and
action-specific domain permissions remain independent. This immutable snapshot
does not establish current cancellation/reassignment eligibility. Fresh lookup
and revision comparisons alone do not close a race before an Operations write.
Agree lifecycle states, authorization freshness, mutation coordination and
outstanding schedules/approvals before enabling Operations business routes.

## Verify lookup transport

Set `CONTRACT_TEST_DATABASE_URL` to a fresh disposable PostgreSQL database named
`gigzlk_contract_transport_test`, then run `npm ci` and `npm test` here. The test
applies both migrations and seeds accepted context; it does not import a real
Marketplace offer. Reruns require a new empty database or isolated empty schema.
The Contract CI workflow provisions a fresh database for each run.

Tests use real HTTP, generated RSA keys, PostgreSQL assignment lookup and durable
replay storage, including concurrent duplicate requests and a recreated
authority/pool. Scope decisions are explicit test policies. Targeted outage and
inconsistent-state cases use doubles. This does not constitute joint live
Operations or Auth-persistence verification.

## Verify across separate databases

Build services/marketplace and services/contract. Set
MARKETPLACE_TEST_DATABASE_URL to a fresh disposable gigzlk_marketplace_test
database and CONTRACT_TEST_DATABASE_URL to a fresh disposable
gigzlk_contract_test database. From services/marketplace run:

node --test test/offer-contract-integration.cjs

The test applies both services' migrations to their respective databases.
It uses a real Marketplace HTTP server with generated token keys and a
synthetic write authority, plus synthetic Contract service authorization
and an in-process source adapter. It verifies job capacity races, offer
ownership, original terms, expiry, withdrawal and closure checks, immutable
accepted evidence, concurrent Contract imports and commit-acknowledgement
recovery. Production service authentication and transport remain pending.

Marketplace CI runs this existing test as `offer-contract-integration`, with
locked installs and builds for both services. Changes under `services/contract`
also trigger that workflow. The job starts fresh Marketplace and Contract
PostgreSQL service containers on separate ports; no manual migration step is
needed because this test applies its own migrations. Local reruns likewise
require fresh databases or isolated empty schemas in the named test databases.
This CI job is separate from Contract's lookup-transport tests and Marketplace's
default `npm test`. It does not enable handoff workers, network transport or
production authority adapters.
