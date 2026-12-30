# Learning independent-control adapter foundation

No startup attachment, accepting provider, resource grant or activation approval.
`src/independent-control.ts` implements the existing bridge's `readLocalControl`
and `assertIndependentCurrent` shape, with a separate trusted operator update port.
Missing, expired, future, revoked, mismatched and rolled-back records deny with
fixed `503 AUTH_UNAVAILABLE`. Revocation is terminal within the configured epoch.
Updates require exact checkpoint CAS and consecutive revisions; uncertain writes
must be read/reconciled, never replaced or blindly retried.

## Protected store contract and restart

The injected synchronous/local store must authenticate reads and atomically persist
record plus independent durable revision/digest checkpoint before acknowledging CAS.
Its checkpoint and credentials must be outside Learning application backup/restore
and protected against rollback by a separately reviewed authority. On restart the
adapter re-reads that checkpoint; no process-local counter or restored application
row establishes freshness. Restoring BOTH the record and trusted checkpoint cannot
be detected by this adapter: the provider must prevent that failure. No production
storage implementation or credential provisioning is supplied. Synchronous callbacks
must be locally bounded and do no network IO, including under Learning row locks.

Only an independently authorized provisioning/revocation operator may receive the
update port. The adapter does not authenticate operators, mint resource rights,
recover revoked epochs, or install itself into main.ts/learning.module.ts.

## Disposable checks

From repository root:

    npm --prefix services/learning test
    npm --prefix services/learning run typecheck
    npm --prefix services/learning run lint

The test/independent-control.cjs fixture uses temporary record/checkpoint files,
removes them on completion and models application-record rollback separately from
an independent checkpoint. Its filesystem CAS is a SINGLE-PROCESS FIXTURE, not an
atomic multi-process production implementation. Restart tests recreate the adapter
against retained fixture files; they are not a live service restart acceptance test.
Existing native PostgreSQL and restore drills remain separate evidence.

Member 1 must confirm original invocation/delegation, encrypted custody and immediate
logout fencing; Member 2 must confirm registered issuer/audience/key/session-check
and revocation propagation. Members 1/2/4 must ratify resource grants, independent
control ownership/provisioning, durability, rotation, restore recovery and composed
negative-path tests before any live wiring. Passing tests grants no approval.
All protected gates, existing migrations and denied Crew transports are unchanged.
