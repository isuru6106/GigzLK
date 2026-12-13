# Assertion examples and Slice 4 scopes

Use the existing `operations-assertion-keys.template.json` format with
`AUTH_ASSERTION_KEYS_FILE`; replace only its public PEM placeholder after review.
The actual parser rejects the unrendered placeholder. No private key belongs here.
`AUTH_OPERATIONS_SERVICE_ISSUER` permits the existing Auth session-check POST only.
Key entries establish issuer/subject/receiving audience, not domain actions.

| Requested Contract action | Active example / mapping |
| --- | --- |
| ACCEPTED_OFFER_HANDOFF | Pending; no reviewed HTTP schema, caller-scoped operation lookup or payload-authority registration. Not an alias of internal RECORD_ACCEPTANCE. |
| REPLACEMENT_CONTRACT_HANDOFF | Pending; original/replacement linkage and separate Operations mutation grant absent. READ_ASSIGNMENT does not authorize it. |
| READ_COMPLETION_EVIDENCE | Pending; Operations evidence and Payment/Reviews requirements are not yet aligned. No Auth or Contract grant added. |
| READ_ASSIGNMENT_MEMBERSHIP | Pending per consumer/disclosure policy. Not an alias of Operations READ_ASSIGNMENT. |

The only existing Contract transport registration in this example family is
Operations issuer/subject `urn:gigzlk:local:service:operations`, receiving audience
`urn:gigzlk:local:contract`, GET `/internal/v1/contracts/assignments/{UUID}`,
receiver action READ_ASSIGNMENT. This is **separate** from the Auth template's
`urn:gigzlk:local:auth` audience and delegated user audience `marketplace`.
Fresh RS256 assertions, exact registered kid/issuer/subject/audience, expiry and
durable replay admission remain required. Current local registration/resource
checks follow admission; repeated disclosure checks do not consume replay twice.
No new individual-assertion revocation protocol is introduced.

Marketplace BFF/backend, Contract, Payment, Chat/Notification/Reviews/Dispute,
Learning/Crew/ML each require their own approved receiving registration and current
resource/delegation policy. Unapproved combinations remain disabled, not wildcard
keys or additional actions in this JSON schema. `AUTH_RECOVERY_REGISTRATIONS_FILE`
is a separate cancellation-only manifest; leave unprovisioned manifests absent.
Normal RecoveryRestoreAuthority and production gates remain default-denying.

See `docs/api/member2-slice4-cross-service-contracts-v1.md` for evidence and blockers.
