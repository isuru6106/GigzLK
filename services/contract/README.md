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
roles and administrative protections, authenticated HTTP/service adapters,
event publication and deployment are pending. Authority is required on exact
retries as well as initial calls. Cross-service revocation and permission
freshness must be agreed before live integration.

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
