# Member 4 local socket ingress and restricted Chat database readiness

Baseline main: `2df6e1a6d6834fd07a7d0228aabaa04c95ea6472`.
Branch: `feat/member4-socket-db-readiness`. Readiness foundation only; neither
this document nor successful synthetic tests approves live admission/activation.

## Local gateway contract

The optional `business-gateway-local` Compose profile proxies WebSocket-only
`/socket.io` and `/socket.io/` to `host.docker.internal:3015`, unchanged URI.
Exact allowed Origin is `http://localhost:18081`; missing/null/foreign origins deny.
Only GET with Upgrade:websocket and Connection including Upgrade is forwarded.
Fresh Engine.IO4 queries require EIO=4 and transport=websocket (either order), with
optional final `t` identifier. Polling, sid resumption, duplicate/unknown/token
queries, other methods and near-match paths deny. This matches the current
websocket-only, no connection-state-recovery browser adapter; different Engine.IO
query extensions require explicit review rather than silently broadening it.

Upstream HTTP/1.1 receives Upgrade/Connection, original Origin/Cookie and WebSocket
key/version only. Arbitrary Authorization, user/role/forwarded identity headers and
subprotocol-carried credentials are not forwarded. Cookies are untrusted input to
Chat's independently verified admission, not gateway-minted permission. Ordinary
API/UI routes still clear Connection and never forward WebSocket Upgrade.
The socket proxy uses60s idle timeouts, no retries/cache, IPv4 Docker DNS; unchanged
non-socket limits/timeouts still apply. This local HTTP gateway is not production
TLS or an accepting browser-cookie/session contract. ChatSocketGateway still uses
DeniedSocketAuthority; no new handshake, moderation timer or relay provider is wired.

## Port and secret separation

- Host Marketplace:3012; host Chat:3015 via explicit PORT (updated Chat example).
  Chat's code fallback remains3012; do not omit PORT when sharing a host.
- Host Next BFF:3000; optional gateway loopback18081. Next must be reachable from
  Docker in the isolated development network; normal Next script is loopback-only.
- Chat `DATABASE_URL` uses a separate restricted Chat LOGIN identity. Relay and
  reviewed moderation hosts each use their own connection identity/pool; do not
  reuse migration owner, DB administrator, Auth keys or BFF custody credentials.
- `CHAT_REDIS_URL` and `CHAT_SOCKET_ORIGINS` remain optional server settings; they
  grant no admission. Use the same exact local browser Origin when later reviewed.
- Keep `CHAT_RUNTIME_PROFILE=DISABLED`, `CORE_SPINE_RUNTIME_PROFILE=DISABLED` and
  all production/outbox/SMTP/custody/reset gates unchanged. No real .env/key changes.

## Owner-run database provisioning packet

`infrastructure/postgres/chat-runtime-roles.sql` is a new, explicit administrative
script, not an applied migration or application startup hook. It must be reviewed
by the Chat/schema and provisioning owners before an accepting deployment. Run
once after migrations001..003 in dedicated database `gigzlk_chat`, schema public,
under an operator with role provisioning and schema-owner authority. A repeated
run or existing role fails rather than silently changing unrelated memberships.
All provisioning statements are enclosed in one transaction. Do not alter applied
migrations. No script is applied to shared databases by this change.

| NOLOGIN group | Granted capabilities |
|---|---|
| `gigzlk_chat_runtime` | SELECT conversation/message/receipt/deletion/handoff; INSERT conversation/message/receipt; UPDATE receipt sequence only; identity-sequence USAGE; conversation row locking |
| `gigzlk_chat_relay` | SELECT those five tables; UPDATE handoff published_at only, sufficient for FOR UPDATE SKIP LOCKED and one-time settlement |
| `gigzlk_chat_moderator` | Separate reviewed moderation host: SELECT conversation/message/deletion/handoff, conversation row locking, INSERT deletion and trigger-required handoff |

No role receives LOGIN/password, superuser, createdb, createrole, replication,
bypass-RLS, object ownership, DDL, DELETE/TRUNCATE, broad UPDATE or future-object
default grants. Each role receives CONNECT only to Chat and public-schema USAGE.
PUBLIC CREATE and Chat CONNECT/TEMP are revoked. Other service databases must
retain their existing PUBLIC CONNECT revocations; these scripts grant nothing on
another database. Existing LOGIN roles/memberships/default grants must be inventoried
separately: attaching a restricted group cannot remove privileges inherited elsewhere.
A named operator provisions individual restricted LOGIN credentials and grants only
the needed NOLOGIN group, with no ADMIN OPTION; runtime cannot provision/revoke roles.

**Lock detail:** PostgreSQL requires UPDATE privilege on at least one column for
SELECT FOR UPDATE/SHARE. Runtime/moderator receive UPDATE(id) on conversation only.
The owner-installed immutable-conversation trigger rejects any changed row, so this
lock permission cannot rebind identifiers or parties. Ordinary runtime does not
receive moderation INSERTs. The existing redaction enqueue trigger is SECURITY
INVOKER; the separate moderator must have INSERT on handoff or deletion rolls back.
The script changes no trigger to SECURITY DEFINER and grants no owner membership.
Existing receipt/retention/handoff triggers continue to enforce monotonicity and
append-only evidence. A restricted DB role does not replace application principal,
assignment membership, action, moderation or recipient disclosure checks.

## Tests and remaining acceptance

Run from repository root with Docker available:

```powershell
node --test infrastructure/gateway/business-local.test.cjs
node --test infrastructure/postgres/chat-runtime-roles.test.cjs
docker compose -f infrastructure/gateway/compose.business-local.yaml --profile business-gateway-local --profile mail-sink-local config --quiet
```

The gateway suite starts real Nginx with synthetic HTTP/WebSocket upstreams, runs
nginx -t, checks forwarding and denials, then removes only its owned container and
network. PostgreSQL tests create a network-isolated, no-host-port disposable database,
apply existing migrations and the provisioning script, and use distinct restricted
LOGIN connections. Trust authentication is confined to this disposable fixture;
it is not a shared/local-stack configuration recommendation. Tests check allowed
inserts/locks/trigger enqueue and settlement, immutable bindings, no DDL/evidence
destruction, no cross-service DB connection and no role escalation. They do not
claim accepting Auth/socket or production least-privilege acceptance.

Member1/2 must supply reviewed session-cookie/payload/custody and socket admission
contracts; Member3 must review moderator/relay composition and resource/disclosure
rules; Member4/provisioning operator must review actual role memberships, TLS and
restore/freshness/budget authority. Selector dispatch from #342 already exists;
accepting authenticated search custody remains blocked, as corrected in the Chat
handoff. No production switch, runtime grant, private key or live relay is enabled.

Observed checks for this increment:

- `node --test infrastructure/gateway/business-local.test.cjs`: **9/9 passed**,
  0 failures/skips (parent plus8 subtests); includes real `nginx -t` and101 Upgrade.
- `node --test infrastructure/postgres/chat-runtime-roles.test.cjs`: **7/7 passed**,
  0 failures/skips (parent plus6 subtests), separate restricted LOGIN connections;
  final fixture uses tmpfs database storage and no host ports.
- Both changed test scripts pass `node --check`.
- `docker compose -f infrastructure/gateway/compose.business-local.yaml --profile business-gateway-local --profile mail-sink-local config --quiet`: passed.
- `git diff --check`: passed. Applied migrations and application runtime source
  remain unchanged; no frontend styling, credentials or real .env edits.

Full application builds, accepting Auth/BFF/socket E2E, real Redis fanout and
production role/restore/TLS verification were not run for this config/SQL change.
The synthetic WebSocket upstream proves proxy boundaries, not authenticated Chat
admission. Test containers/networks/processes were removed; shared services and
volumes were not modified. Changes remain uncommitted on the feature branch.
