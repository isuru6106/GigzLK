# Phase 3 isolated local HTTPS and database readiness

Base: main `0b4f8a2`. Infrastructure readiness only; no accepting runtime approval.
Use `https://localhost:18444` consistently for browser/BFF/Chat origin and approved
verification/reset links. HTTP18081 remains unchanged; do not mix cookies across
these origins or treat HTTP as a fallback for an HTTPS failure.

## Certificates and ingress

Reuse the exact certificate generation steps in infrastructure/gateway/README.md:
create ignored infrastructure/gateway/.local, then run generate-dev-certs.cjs
with Node/OpenSSL or the documented existing gigzlk-auth-migrate:dev container.
The generator refuses overwrites; certificates cover localhost and last30days.
Only gateway.crt/key are mounted into Nginx. Never mount ca.key into a service.
Trust ca.crt in an isolated browser profile/OS trust store after verifying its
fingerprint; Node clients may explicitly use NODE_EXTRA_CA_CERTS with ca.crt.
Never disable TLS verification or commit certificates/private keys.

From this worktree root, operator-run commands (not automatic activation):

```powershell
docker compose -f infrastructure/gateway/compose.business-https-local.yaml --profile business-https-local config --quiet
docker compose -f infrastructure/gateway/compose.business-https-local.yaml --profile business-https-local up -d
docker compose -f infrastructure/gateway/compose.business-https-local.yaml --profile business-https-local exec -T business-gateway-https nginx -t
powershell -NoProfile -File infrastructure/gateway/check-local-readiness.ps1
```

HTTPS gateway keeps the HTTP gateway route/method allowlist; websocket-only
/socket.io accepts exact Origin https://localhost:18444. Cookie forwarding grants
no authority. X-Forwarded-Proto is overwritten to https, not copied from clients;
BFF must independently validate its configured origin, custody and proxy boundary.
Set MARKETPLACE_BFF_ORIGIN and CHAT_SOCKET_ORIGINS to https://localhost:18444 in
private process configuration only after owners review the accepting composition.
Next must listen on a Docker-reachable interface, with firewall/network isolation.
Configure NOTIFICATION_VERIFICATION_ORIGIN and NOTIFICATION_RESET_ORIGIN to that
HTTPS origin. Exact *_PATH values must match the reviewed browser pages; no path
is invented here. Secure session/pre-auth cookies and Strict recovery cookie remain
separate contracts. TLS termination does not supply cookie delivery or payload proof.

## Migration and provisioning order

1. Dedicated Auth database: use migration-owner credentials, run all outstanding
   services/auth/prisma/migrations in lexical order with Prisma migrate deploy.
   Recent additions: 20261218_password_reset_supersession,
   20261219_reset_rate_admission, 20261219_reset_request_queue. Check migration
   status first; never reapply applied SQL or use reset/push to bypass history.
2. Dedicated Notification database/schema: deploy the complete chain:
   20261123165544_init_verification_notifications,
   20261206110000_add_notification_inbox, 20261212090000_recipient_inbox,
   20261218220000_password_reset_delivery. Match Prisma schema and search_path.
3. Dedicated gigzlk_chat: apply 001_chat.sql, 002_read_and_moderation.sql,
   003_redaction_handoff.sql in order, each in a transaction using psql -X with
   ON_ERROR_STOP. Inspect existing schema/history first; no automatic reruns.
4. Provisioning/schema owner applies infrastructure/postgres/chat-runtime-roles.sql
   once after001..003. It already contains BEGIN/COMMIT; do not wrap in another
   transaction. Existing roles fail rather than receiving silent privilege changes.
5. Named provisioning operator creates separate runtime/relay/moderator LOGIN
   identities (NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS),
   injects credentials privately and grants only the corresponding NOLOGIN group
   without ADMIN OPTION. Never use migration-owner credentials in runtime.

Grant inventory: gigzlk_chat_runtime reads five Chat tables, inserts conversation,
message/receipt, updates receipt sequence and uses message identity sequence;
UPDATE(id) conversation permits locks but the immutable trigger prevents rebinding.
Relay reads five tables and updates only handoff published_at. Moderator is separate:
reads its required four tables, locks conversation, inserts deletion and trigger-
required handoff. No DELETE/TRUNCATE/DDL/owner rights. PUBLIC CREATE/Chat CONNECT/TEMP
are revoked by the script. Other databases must independently revoke PUBLIC CONNECT.

Operator audit: inspect pg_roles privilege attributes; pg_auth_members including
admin_option and recursive memberships; information_schema.role_table_grants and
role_column_grants; schema/database/sequence ACLs, object owners and default ACLs.
Verify every LOGIN has only its intended memberships, no owner role inheritance,
no cross-service connection or foreign-schema grants, and no SECURITY DEFINER
bypass. Existing scripts cannot establish the safety of pre-existing memberships.
Run chat-runtime-roles.test.cjs with separate restricted LOGIN connections before
acceptance. Auth/Notification new reset queue/worker grants still require their
owners' exact privilege packets; Chat grants do not authorize them.

## Reachability and activation checklist

- [ ] Postgres host5433/container5432; Redis6379; Kafka host9092/internal kafka:29092.
- [ ] Mailpit host SMTP11025/container1025 and UI18025/container8025; private synthetic
      test schema/recipients only, no internet relay. Use separate Compose mail-sink-local
      profile from compose.business-local.yaml. SMTP plaintext remains sink-only.
- [ ] Auth3006, Notification3011, Marketplace3012, Chat3015, BFF3000 reachable from
      their actual callers. compose.auth.yaml Auth has no host publication: select
      an explicit isolated host-process/network composition before BFF attachment.
- [ ] HTTP gateway18081 and opt-in HTTPS18444 checked independently. TCP checker
      verifies only host listeners, not Docker DNS, TLS, authorization or health.
- [ ] Validate TLS using the generated CA (never curl -k); verify nginx -t.
- [ ] Members1/2 finish opaque IDs, shared PreauthContextStore, PayloadProofV1 trusted
      verification/canonical bytes and first-contact cookie/uncertainty fencing.
- [ ] Member1 mounts accepting client-context/account/session ports and durable custody.
- [ ] Members2/3 wire reset RECORD/CLAIM/SETTLE worker and Notification submit/read/cancel
      with original identities, approved HTTPS paths and independent current grants.
- [ ] Member3 installs verified socket cookie/session/membership admission; tests
      cross-account denial, reconnect/redaction and Redis fanout.
- [ ] Joint register -> Mailpit verification -> login -> reset -> protected search ->
      socket test includes timeout/lost-ACK, revocation and enumeration negatives.

CORE_SPINE_RUNTIME_PROFILE and normal service profiles remain DISABLED; outboxes
stay disabled. Dedicated Mailpit settings are documented in notification-worker-local.md,
not a production override. Category/location/shift population remains separate work.
Missing authority, accepting ports, schema readiness or protected restore evidence
must deny. No script here changes grants, migrations, gates or starts applications.

## Verification for this branch

- HTTPS configuration parity/security tests: 2/2 passed.
- Node syntax and PowerShell parser checks: passed; git diff --check passed.
- Existing Docker-backed gateway and SQL privilege suites were attempted: both
  failed before fixture startup because docker is unavailable (spawnSync ENOENT).
  No container/database was created. nginx -t, Compose engine validation and actual
  restricted-role execution therefore remain pending on a Docker-equipped runner.
- No accepting E2E, shared database migration, grant provisioning or activation
  was performed. Historical9/9 and7/7 evidence is not claimed as a rerun here.
