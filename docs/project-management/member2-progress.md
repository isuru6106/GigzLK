# Member 2 progress

Evidence date: 12 December 2026 (Asia/Colombo).
Authoritative snapshot: `origin/main` at `1ccd788`.

- [x] PR #309 merged at `1261d4e`: preserved existing PostgreSQL domains, added
  controlled runtime composition and transactional event custody/delivery implementation.
- [x] Follow-up `1cd8c0b` is included: synchronous Contract authority revalidation
  after lock acquisition and before INSERT, with real lock-wait revocation regression.
- [x] Auth/User/Job/Application/Contract persistence, outbox/retry and isolated
  JNP-CANCEL-01 milestones are recorded in the [delivery checklist](member2-checklist.md).

The remaining Auth browser-custody authority path, Contract activation/completion
live publishing and unapproved Kafka registrations are each **Implemented — gated
(`default-deny`), awaiting Phase 2 activation sign-off**. This means the denying
boundaries and available implementation ports exist; accepting authority, approved
business semantics and deployment registrations are not claimed complete.

See [remaining tasks](member2-remaining-tasks.md) for owners and verification gaps.
No percentage is calculated from these implementation checkboxes. This documentation
sync neither runs service tests nor authorizes deployment, cleanup or retirement.
