# Member 2 remaining work

Snapshot: `origin/main` at `1ccd788`, 12 December 2026 (Asia/Colombo).
The [checklist](member2-checklist.md) records completed implementation and evidence.
PR #309, including its concurrency fix, is merged; do not repeat that work.

## Activation decisions and verification

1. Auth browser-custody authority path: **Implemented — gated (`default-deny`), awaiting Phase 2 activation sign-off**.
   Members 1/2 must settle accepting context/payload authority, custody/browser
   continuity and delivery/recovery verification; Member 4 reviews deployment/restore.
2. `contract.activated` / `contract.completed` live event publishing:
   **Implemented — gated (`default-deny`), awaiting Phase 2 activation sign-off**.
   Members 2/3 must approve lifecycle/funding/readiness and exact completion-approval
   bindings before accepting transition authority or publishing real lifecycle events.
3. Unapproved Kafka topic/schema registrations:
   **Implemented — gated (`default-deny`), awaiting Phase 2 activation sign-off**.
   Relevant service owners and Member 4 must approve topics, schemas, ACLs, consumer
   deduplication/replay and operational ownership. Synthetic registrations are insufficient.

## Deployment and evidence gaps

- [ ] Complete accepting authority/adapters and joint end-to-end negative-path
  verification for the approved scope before requesting activation.
- [ ] Review deployment privileges, migration rollout and measured capacity/retention
  budgets. Capture controls default disabled and deny writes until explicitly configured.
- [ ] Approve real keys/TLS, protected restore/settlement authority and operational
  ownership. Scoped JNP readiness supplies no general production authority.
- [ ] Obtain a successful additional native JNP PostgreSQL runner execution or
  reviewed equivalent evidence; its recorded Windows startup failure ran no tests.
- [ ] Review session-reference inventory, retention/release and retirement separately;
  no cleanup or session retirement is authorized by the merged outbox implementation.

No source changes, activation or fresh test execution are part of this tracker sync.
