# Local restricted LOGIN and private E2E networking packet

Base main87f94b139a17dd76638f6c51e966e227ac840721. Review packet only; no default profiles, receiver registrations,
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
20261221_phase3_local_reset_issue). Apply all Notification migrations to
ONLY gigzlk_notification_test/mailpit_<32 lowercase hex>, with the matching
search_path. Apply Chat001_chat.sql,002_read_and_moderation.sql,
003_redaction_handoff.sql to gigzlk_chat, then chat-runtime-roles.sql once.
Apply the current opaque postgres-preauth-context.sql, then local-custody.sql, to a fresh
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
| auth_runtime | local_e2e_auth_runtime | gigzlk_auth_local/public | authority/replay plus scoped account, admission, session and reset writers (see matrix below) |
| auth_revoker | local_e2e_auth_revoker | gigzlk_auth_local/public | C/control locks, grant SELECT and UPDATE(revokedAt) ONLY |
| notification_api | local_e2e_notification_api | gigzlk_notification_test/mailpit_<32hex> | safe-column initial notification/payload inserts, metadata lookup and cancellation-request updates only; no state/claim writes |
| notification_worker | local_e2e_notification_worker | same isolated schema | delivery state/claims, encrypted payload reads/deletion and metadata retention; no new issuance |
| bff_preauth | local_e2e_bff_preauth | gigzlk_bff_local/bff_phase3 | shared opaque context/CSRF only; unchanged |
| bff_runtime | local_e2e_bff_runtime | gigzlk_bff_local/bff_phase3 | exact #355 pre-auth/custody/receipt/CSRF column plan; search_path=pg_catalog,bff_phase3 |

Auth runtime now includes scoped native registration/verification, login admission,
session issuance/current-state reads and v1 reset/rate/queue/issue writer columns.
Refresh persistence, cancellation/recovery dispatch, retention release, cleanup and
grant provisioning remain excluded. Auth revoker is separate and unchanged.
Notification grants remain limited to VerificationNotification/VerificationPayload.
BFF pre-auth remains separate; bff_runtime adds the exact #355 custody contract.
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
The original #352 receiver mismatch was subsequently addressed by merged #353:
the accept repository uses safe initial INSERT columns, and cancellation records
only the request while the worker owns settlement. Those Member3 runtime files
remain unchanged by this grant expansion. Do not restore broad ACLs to make an
accepting test pass.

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

## Expanded local Auth/BFF writer boundary (main87f94b1)

All entries below are explicit table or column grants, never ALL TABLES/default
privileges. The SQL is the normative column list. No role owns functions/sequences
or may execute application SECURITY DEFINER helpers; existing audit protections,
Notification API claim separation and production profiles remain unchanged.

| Auth objects | Scoped runtime rights / reason |
|---|---|
| Account | SELECT; INSERT identity/email/password hash/creation timestamps plus Prisma-supplied initial status,credentialVersion,marketplaceAuthGeneration; UPDATE passwordHash,credentialVersion,marketplaceAuthGeneration,status,emailVerifiedAt,updatedAt for registration, verification and reset |
| EmailVerificationToken | SELECT; INSERT issuance fields excluding consumedAt; UPDATE consumedAt only |
| ServiceAssertionReplay | SELECT; INSERT issuer/jti/expiry/consumption timestamp; no replay deletion/update |
| AuthAdmissionControl | Existing SELECT/UPDATE(id) lock plus UPDATE(activeHour,closedThroughHour,updatedAt) for hourly advancement; no enabled/epoch/pause writes |
| AuthAdmissionNamespace | SELECT; INSERT id/epoch/hour/openedAt; UPDATE closedAt |
| AuthAdmissionCallerQuota | SELECT; INSERT callerIssuer/tokens/refilledAt; UPDATE tokens/refilledAt |
| AuthAdmissionReservation | SELECT; INSERT reservation identity/authorization/state/times/reconciliation flag; UPDATE state/consumedAt only; no activation acknowledgements, cancellation or retention-release writes |
| AuthLoginAttempt | SELECT; INSERT admission identity/state/deadlines/verification claim; UPDATE state/verificationStartedAt only |
| AuthSession | SELECT; INSERT bound session identity/audience/attempt/authentication/creation/expiry; UPDATE revokedAt only |
| AuthAdmissionCancellationFence | SELECT only; no runtime cancellation-fence creation |
| PasswordResetProof | SELECT; INSERT bound proof/digest/version/creation/expiry fields; UPDATE consumedAt/supersededAt only |
| PasswordResetRateControl / PasswordResetRequestControl | SELECT/UPDATE(id) solely for locks, never enable/config/key/budget writes |
| PasswordResetRateAttempt | SELECT; INSERT exact original admission fields |
| PasswordResetRequest | SELECT; INSERT original encrypted request fields; UPDATE state/updatedAt only |
| AuthPhase3ResetIssue | SELECT; INSERT once-only issuance binding fields; no UPDATE/DELETE |
| AuthPhase3Control / PayloadGrant / ProofReplay | Previous bounded authority/replay plan retained: no new grant/control provisioning |

BFF bff_runtime grants exactly match localBffPrivileges exported by
apps/marketplace/server/auth/local-roles.ts: SELECT on its seven named tables,
explicit initial INSERT columns and exact UPDATE columns only. Existing bff_preauth
uses its old narrower plan and cannot read the new custody tables. New runtime
search_path is explicitly pg_catalog,bff_phase3 for #355 requireRoles compatibility.
Its expected pool bounds and external restore/receiver checks remain host requirements.

Provision the new template with kind=bff_runtime, schema_name=bff_phase3, against
gigzlk_bff_local after both BFF schemas. Auth's same auth_runtime kind gains these
explicitly reviewed writer columns on rerun. Previously excessive ACLs still cause
transactional rejection; no password reset or blanket grant/revoke is performed.

These ACLs permit native statement shapes; application session/action/payload/grant
and restore checks remain mandatory. SQL fixtures do not authorize live business
operations. Existing control rows remain disabled. No migrations or production
runtime settings are modified. Owning/provisioning identities stay separate.

The new tests apply real migrations and both BFF schemas, provision all nine LOGINs
twice, and run valid SQL registration/verification, admission/session, rate/request/
issue and atomic reset/revocation transitions. BFF SQL tests compare every effective
INSERT/UPDATE column against the unchanged #355 export before exercising operation
and paired-receipt confirmation/disable transitions. It also executes the unchanged
#355 requireLocalBffRoles implementation: only its server-only import marker is
removed, and a psql-backed test adapter runs its catalog queries as the direct
restricted LOGIN. No privilege answers are stubbed. This proves ACL compatibility,
not deployment pool/connection lifecycle acceptance. Ciphertext/password strings
in these permission fixtures are labelled synthetic; they are not actual login,
encryption, receiver, restore or end-to-end performance evidence.

Observed verification for this expansion: PostgreSQL role-packet10/10 passed
(parent plus9 subtests), zero failures/skips. All nine LOGIN templates provisioned
twice. The actual #355 checker accepted the new BFF runtime via real catalog SQL;
Node emitted its standard experimental stripTypeScriptTypes warning. Node syntax
and working/staged whitespace checks passed. Initial Auth fixture runs correctly
hit the admission trigger until the fixture owner explicitly seeded/enabled its
local control; final cleanup disables it and removes the disposable cluster.
No failed attempt is counted as passing. No native receiver/browser live E2E or
production/shared role provisioning was performed.

## Native Prisma writer correction (baseline 319ac6f)

The live local registration probe exposed a gap in the earlier SQL-only fixture:
Prisma explicitly includes schema defaults in its Account INSERT. The local Auth
LOGIN now also receives column-scoped INSERT on status, credentialVersion and
marketplaceAuthGeneration. There is still no table-wide INSERT, INSERT on
emailVerifiedAt, grant option, ownership, DDL or cross-service authority. Rerun the
existing auth_runtime packet as the isolated migration owner to add those three
rights; application startup neither provisions nor widens them.

The adjacent writer audit and native regression cover:

| Native path | Required writer columns / existing boundary |
|---|---|
| RegistrationService + createVerificationRegistration | Account identity/email/hash, Prisma initial status/versions and timestamps; EmailVerificationToken id/account/email/tokenHash/expiresAt/createdAt |
| EmailVerificationService | Account status/emailVerifiedAt/updatedAt; EmailVerificationToken consumedAt |
| AssertionAdmissionService | ServiceAssertionReplay issuer/jti/expiresAt/consumedAt |
| Namespace/reservation/consumption | Existing namespace, caller quota, reservation and attempt INSERT fields; control hourly fields and reservation state/consumedAt UPDATE |
| MarketplaceLoginWorkflowService | AuthLoginAttempt verificationStartedAt/state; AuthSession id/account/audience/loginAttemptId/authenticatedAt/createdAt/expiresAt |
| PasswordResetV1Service + confirmReset | Existing proof issue fields and supersededAt/consumedAt; Account hash/version/generation/updatedAt; AuthSession revokedAt |

Only the three Account INSERT defaults needed new grants. Nullable, unpopulated
verification/session/revocation fields did not require additional INSERT rights.
The unchanged effective-privilege/default-ACL audits remain normative.

`infrastructure/postgres/local-e2e-auth-native.test.cjs` runs the built, unchanged
Auth receiving ports and generated Prisma client through a password-authenticated
local_e2e_auth_runtime connection. Its disposable owner applies actual migrations
and this packet, seeds isolated controls and exact signed payload grants, and then
stays separate from the native runtime connection. Native service assertion
signature/replay and payload proof checks run. Keys/passwords are generated and
temporary key files are removed. The Notification submission spy and reset ISSUE
permission are explicitly test bindings: this is not SMTP/browser/live-authority
acceptance. The submission spy checks token visibility on a separate connection
after commit. A final negative case removes the three INSERT rights, reproduces
native registration denial, and checks that no partial account persists.

Verification commands (Node 24, Docker, locked Auth dependencies):

```text
npm --prefix services/auth run build
node --test infrastructure/postgres/local-e2e-auth-native.test.cjs
node --test infrastructure/postgres/local-e2e-login-roles.test.cjs infrastructure/postgres/chat-runtime-roles.test.cjs
```

Prisma generation requires DATABASE_URL to be present. In a clean worktree, supply
an ignored local configuration or a process-scoped, generation-only placeholder;
generation does not connect to that database. The native test itself supplies only
its owned database URL and restores the caller environment afterward.

Observed: native Auth6/6; existing role-packet/Chat audits17/17, zero failures or
skips. Native verification, admission/login, reset supersession, single-use reset,
new-password validation and old-session invalidation passed. These scoped writer
checks do not close full browser/Chat E2E or establish a SEND latency result.
Production defaults, redaction relay denial and JOB_FILTER_NOT_AVAILABLE are
unchanged. See the gateway README for the separate local-only HMR correction.
