# Local restricted LOGIN and private E2E networking packet

Base main63ee27f. Review packet only; no default profiles, receiver registrations,
control rows, outboxes or metadata-filter behavior are enabled. Never apply this
packet to a shared/production PostgreSQL cluster. Named operator approval and all
accepting BFF/Auth/Notification/Chat bindings remain prerequisites.

## Provisioning order and commands

Use an isolated PostgreSQL17 cluster. Before creating LOGINs, the provisioning
owner must inventory existing databases and explicitly revoke PUBLIC CONNECT/TEMP
on each (including postgres/template databases), and PUBLIC CREATE on application
schemas. The packet deliberately refuses inherited PUBLIC cross-database/TEMP or
DDL rights; it does not silently rewrite cluster ACLs. For the dedicated Notification
mailpit and BFF schemas, revoke PUBLIC USAGE on public/other application schemas
so the effective schema audit can prove isolation. Do not do this on the shared
local stack. No migration-owner role may be inherited by a runtime role.

Apply all Auth Prisma migrations in order to gigzlk_auth_local (through
20261220_phase3_payload_authority). Apply all Notification migrations to
ONLY gigzlk_notification_test/mailpit_<32 lowercase hex>, with the matching
search_path. Apply Chat001_chat.sql,002_read_and_moderation.sql,
003_redaction_handoff.sql to gigzlk_chat, then chat-runtime-roles.sql once.
Apply the current opaque postgres-preauth-context.sql to a fresh
bff_phase3 schema in gigzlk_bff_local. Never cast or discard old UUID history.

Run the packet once per kind; repeat safely to check/grant the same narrow plan:

```powershell
psql '<PROVISIONER_CONNECTION_URL>' -X -v ON_ERROR_STOP=1 `
  -v local_only=YES_ISOLATED_CLUSTER -v kind='<KIND>' `
  -v schema_name='<SCHEMA>' -f infrastructure/postgres/local-e2e-login-roles.sql
```

| KIND | LOGIN created | Database/schema | Capability |
|---|---|---|---|
| chat_runtime | local_e2e_chat_runtime | gigzlk_chat/public | member gigzlk_chat_runtime only |
| chat_relay | local_e2e_chat_relay | gigzlk_chat/public | member gigzlk_chat_relay only |
| chat_moderator | local_e2e_chat_moderator | gigzlk_chat/public | member gigzlk_chat_moderator only |
| auth_runtime | local_e2e_auth_runtime | gigzlk_auth_local/public | C/control/grant locks and replay SELECT/INSERT ONLY |
| auth_revoker | local_e2e_auth_revoker | gigzlk_auth_local/public | C/control locks, grant SELECT and UPDATE(revokedAt) ONLY |
| notification_api | local_e2e_notification_api | gigzlk_notification_test/mailpit_<32hex> | safe-column initial notification/payload inserts, metadata lookup and cancellation-request updates only; no state/claim writes |
| notification_worker | local_e2e_notification_worker | same isolated schema | delivery state/claims, encrypted payload reads/deletion and metadata retention; no new issuance |
| bff_preauth | local_e2e_bff_preauth | gigzlk_bff_local/bff_phase3 | shared opaque context/CSRF SELECT/INSERT, confirmation and locking columns only |

Auth rows are **bounded Phase3 authority templates, NOT full login/session/reset
runtime grants**. Account/session/reset/registration privileges must be separately
reviewed against Member2's full writer inventory. Notification templates cover only
VerificationNotification/VerificationPayload, not recipient inbox/business events.
BFF template covers only pre-auth, NOT encrypted authenticated custody/delivery.
Passing this packet is not sufficient for accepting E2E activation.

All new LOGINs have PASSWORD NULL: no TCP password authentication until the operator
sets credentials privately using interactive psql \password <LOGIN> and configures
SCRAM-SHA-256 in the isolated server. Never use command-line passwords, SQL logs or
committed .env files. Existing credentials are not overwritten on rerun. Migrations,
provisioning, runtime and revocation use separate identities. This packet changes
only a per-database search_path, intended memberships and listed ACLs. Unsafe existing
attributes/memberships/ownership/excess effective grants cause transactional failure;
no automatic privilege laundering or credential rotation occurs.

## Private host/Docker reachability (Windows Docker Desktop)

Loopback inside a container is not host loopback. Do not expose BFF/Auth publicly
or assume host.docker.internal can reach a process bound only to127.0.0.1.
Use this explicit host-oriented composition, after provisioning/adapter review:

1. Keep BFF on the host. Select the Docker-only host virtual-interface address
   <DOCKER_HOST_PRIVATE_IP>, verified with Get-NetIPAddress/Get-NetRoute; never a
   Wi-Fi/Ethernet/public address. Start Next from apps/marketplace with:
   `npm.cmd exec -- next dev --hostname <DOCKER_HOST_PRIVATE_IP> --port 3000`.
   Windows Firewall must allow3000 only from the actual Docker subnet/interface;
   verify denial from LAN and other interfaces. Do not use0.0.0.0. If Docker Desktop
   supplies no stable private host interface, STOP and use a reviewed private
   container-network host composition; do not widen the firewall as a workaround.
2. Run Auth via the existing compose.auth.yaml overlay with an operator-local
   ignored override adding only `ports: ["127.0.0.1:3006:3006"]` to auth. Keep its
   database secret and auth_private network unchanged. Host BFF can then reach
   http://127.0.0.1:3006. No Auth route is added to the public gateway. Real receiving
   Auth transports/typed binding remain Member2-owned; health alone is not acceptance.
3. Copy nginx.business-https-local.conf to ignored .local/nginx.host-private.conf,
   replacing ONLY `host.docker.internal:3000` with <DOCKER_HOST_PRIVATE_IP>:3000.
   In an operator-local Compose override for compose.business-https-local.yaml,
   replace the /etc/nginx/nginx.conf bind source with that file. Keep localhost18444,
   exact HTTPS Origin, trusted dev cert mounts, route allowlist and default denial.
   Do not commit machine IPs, private overrides or certificates. Validate the merged
   Compose config with --quiet and nginx -t before starting any accepting host.
4. Verify from the gateway namespace: BFF privateIP:3000 is reachable; browser can
   use only https://localhost:18444. Verify host Auth127.0.0.1:3006 and no LAN
   access to3000/3006. Keep Marketplace3012 and Chat3015 separate. Socket upstream
   reachability still needs its own reviewed private interface/cookie authority.

This is an operator networking NOTE, not an activated or universally portable
Docker Desktop configuration. Actual host interface/firewall and accepting HTTP
reachability are environment checks; they were not performed by the SQL fixture.
Keep CORE_SPINE_RUNTIME_PROFILE, outbox and other normal/production gates unchanged.
The Mailpit-specific profile remains isolated; the role script enables no sender.

## Verification

```powershell
node --test infrastructure/postgres/local-e2e-login-roles.test.cjs
node --test infrastructure/postgres/chat-runtime-roles.test.cjs
```

The runner uses a network-none, no-host-port, tmpfs PostgreSQL fixture, actual
migration SQL and separate LOGIN connections. Fixture-only trust authentication
is not a deployment recommendation. It applies each template twice and checks
DDL/escalation/cross-database denial, Auth revoker separation, Notification API vs
worker boundaries, BFF locking and detection of excess ACLs/memberships/ownership.
No real provider, browser delivery, protected restore, Auth full-path writer grants,
SQL owner-to-runtime equivalence or metadata population acceptance is claimed.

Observed verification for this increment: combined local-role and existing Chat
privilege suites14/14 passed, zero failures/skips. Includes actual Auth19,
Notification4 and Chat3 migrations plus the current BFF schema in the owned
PostgreSQL fixture. Node syntax and staged whitespace checks passed. All owned
containers were removed. No existing host networking/firewall, shared credentials,
production roles, accepting endpoints or E2E activation were changed or verified.

## Audit corrections: Notification separation and future ACLs

Notification API INSERT is column-scoped: id,callerId,requestId,fingerprint,
fingerprintKeyId,templateId,expiresAt,sendBefore,metadataDeleteAfter,nextAttemptAt,
createdAt,updatedAt. status/attempts/deliveryOutcome/claimId/claimExpiresAt and
providerReference cannot be supplied; database defaults produce QUEUED/zero/
NOT_SENT/no claim. API UPDATE allows only cancellationRequested and updatedAt,
not identity, state, claim or attempt fields. Existing rows cannot be claimed,
unclaimed or arbitrarily transitioned by this role. The delivery worker retains
its independent state/claim writes and cannot INSERT new notifications.

This is **cancellation request**, not a full inline cancellation transition.
Member3's existing accept repository explicitly supplies protected initial state
fields, and its cancel repository changes status/clears claim fields. Those calls
will intentionally fail under this tighter template until Member3 reviews a safe
insert and worker-owned cancellation path. No Member3 runtime code or migration is
changed here. Do not restore broad ACLs to make an accepting test pass.

Existing installations of the old template retain their ACLs until independently
reviewed remediation. This packet does not silently revoke them: rerun fails the
excess effective-privilege audit and rolls back. Operators must inspect/revoke only
the now-unapproved grants under separate approval, then rerun provisioning.

Explicit effective default ACL entries for the role, its inherited groups or
PUBLIC now fail provisioning whether or not WITH GRANT OPTION is present. This
conservative rule rejects future table/sequence/function/type grants before object
creation, including ordinary SELECT. It does not rewrite owner default privileges.
The regression installs ordinary default SELECT, verifies failure while the future
table is absent, revokes the fixture grant, reprovisions, then verifies denied read
on the newly created table. Notification tests use valid seeded records, successful
safe INSERT/worker claim/API cancellation-request operations, and SQLSTATE42501
assertions for denied INSERT/claim/unclaim/state/attempt and worker issuance.
Correction verification: node --test infrastructure/postgres/local-e2e-login-roles.test.cjs
passed8/8 (parent plus7 subtests), zero failures/skips. Node --check and
working/staged git diff --check passed. Owned PostgreSQL fixture removed; no shared
roles, root files, production defaults or metadata-filter implementation changed.
