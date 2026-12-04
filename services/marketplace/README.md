# Marketplace Job publication and Application submission

This first Member 2 slice implements two NestJS application providers backed
by PostgreSQL. Supply a pool for a marketplace-owned database via
`MarketplaceModule.withPool(pool)`. Apply the SQL migration to that database
before wiring the providers. The host owns the pool lifecycle.

- Job publication records the verified Marketplace account as publisher,
  validates title, description, and a positive proposed LKR budget in minor
  units, and persists the publication time. Pass a stable UUID request ID for
  retries. Reusing it for a different normalized payload returns conflict.
- Application submission derives the applicant from the verified Marketplace
  account. It requires an existing published job, rejects self-application,
  and persists one application per account and job. An identical retry returns
  the original application. A changed message returns conflict.

The caller must supply a principal derived from verified Auth claims through a
trusted adapter. These providers expose no HTTP routes. Publisher and worker
profile eligibility, job drafts and closure, withdrawal, selection, Contract
creation, funding, and BFF integration are subsequent work. Job and Application
share a database in this slice to enforce the job relationship transactionally.
The service layout, limits, currency, and downstream payloads require team
review before public integration.

## Verify

Use Node 24. Set `MARKETPLACE_TEST_DATABASE_URL` to an empty disposable
PostgreSQL database named `gigzlk_marketplace_test`. The integration test
creates the two marketplace tables and fixtures in that database.

```powershell
npm.cmd ci
npm.cmd test
```
