# Chat local accepting executable startup v1

Based on main `f893093` after #357. References: #353 local grants and post-wait
fencing, #355 confirmed BFF session boundary, #352/#356 restricted LOGIN packet.
This changes Chat startup composition, not production defaults or joint activation.

## Explicit host installation

`services/chat/src/main.ts` calls `attachLocalChatStartup` before listening. It
attaches the returned socket gateway and GET-history authority, then installs the
existing Redis adapter. No HTTP mutation, Notification push or redaction publisher
is added. The relay flag remains false and no relay worker is started.

Accepting startup requires all of:

| Setting | Required value |
| --- | --- |
| `NODE_ENV` | `development` for the real #355 BFF host; production always denied |
| `PORT` | `3015` |
| `CHAT_ACCEPTING_COMPOSITION` | `true` |
| `CHAT_RUNTIME_PROFILE` | `REVIEWED_NON_PRODUCTION` |
| `CHAT_BROWSER_ORIGIN`, `CHAT_SOCKET_ORIGINS` | exactly `https://localhost:18444` |
| `CHAT_SESSION_COOKIE_NAME` | `gigzlk-session` |
| `CHAT_REDACTION_RELAY_ENABLED` | `false` |
| `CHAT_LOCAL_BINDINGS` | `LOCAL_E2E_V1` |
| `CHAT_LOCAL_EPOCH` | independently provisioned #353 control UUID |
| `CHAT_REDIS_URL` | separately configured existing Redis transport |
| `CHAT_AUTHORITY_DATABASE_URL` | separate restricted #353 authorizer connection |
| `DATABASE_URL` | direct restricted `local_e2e_chat_runtime` LOGIN |
| `CHAT_LOCAL_HOST_MODULE` | explicit absolute trusted operator `.js` module |

The runtime URL must name `gigzlk_chat` on localhost/127.0.0.1/private Compose
`postgres`, use that exact LOGIN, and have no query/fragment overrides. Startup
checks the actual database, direct role, public schema, no owner/privileged role
and no schema CREATE authority. Apply the unchanged #352/#356 packet independently;
application startup never runs DDL, creates grants or falls back to an owner.
The [separate authorizer URL and registry requirements](member3-local-accepting-bindings-v1.md)
still apply and are rechecked on operations. Redis readiness is independently required.

Missing/invalid opt-ins, missing module/export, incomplete resolver methods,
failed runtime-role checks or attachment errors leave `DeniedSocketAuthority` and
unavailable HTTP recovery authority installed. Normal base configuration/profile
validation can still reject startup. No error installs synthetic authority.

The trusted module exports this **server-only** factory:

```ts
exports.createLocalChatHost = async ({ env }) => {
  // Obtain the independently configured #355 host and reviewed Contract reader.
  // Supply credentials/restore/key custody privately; never use browser input.
  return {
    chat: bffHost.chat,              // resolveCookie and current from #355
    assignment: currentAssignment,  // exact current Contract-backed lookup
    close: closeOwnedDependencies,  // optional asynchronous shutdown
  };
};
```

This is an injection contract, not a supplied synthetic implementation. Use the
actual `createLocalAcceptingBffHost` / `installLocalAcceptingBffHost` result and
owner-reviewed native receiver/assignment bindings. If importing Marketplace's
server-only source in a standalone Node host, use its `react-server` condition
and supported Node 24 tooling. The factory owns cleanup if its own construction
fails. No host module is selected automatically or shipped with real credentials.

Assignment results contain `assignmentId`, `workerId`, `publisherId`, `state`,
`revision` and distinct `acceptedContractRevision`. Local permission rows alone
cannot supply assignment or identity facts. Missing authoritative lookup denies.

## Identity, writes and recovery

The #355 BFF binding ID identifies confirmed encrypted custody. Chat retains that
immutable upstream session separately from its own private admission handle;
`host.chat.current` always receives the BFF's original binding ID. Both handles
are pinned; a changed BFF custody ID, account, service or session cannot be adopted.
No cookie selector, access token or private handle is exposed in a Chat DTO.

Existing WebSocket-only transport, exact Origin checks, current session checks,
participant isolation and scoped `OPEN`/`HISTORY`/`SEND` grants remain in force.
The #353 final action-grant reread after assignment/session waits is preserved,
including row-lock revalidation. GET history recovery uses the same attachment;
native HTTP writes remain denied by the existing cookie/delegation boundary.
Jobs and conversation IDs remain distinct. No new room provisioning policy is added.

## Verification and acceptance boundary

`npm run test:local-startup` runs the **packaged `dist/main.js` process** on3015
against a dedicated owned PostgreSQL/Redis fixture. It also needs Marketplace's
locked dependencies for the actual #355 BFF source. Test fixture provisioning must
apply Chat migrations001..003, #353 registry DDL and unchanged #352/#356 Chat/BFF
LOGIN packets, plus #355 pre-auth/custody DDL. No shared service is stopped or used.

The test requires private fixture URLs `CHAT_STARTUP_OWNER_URL`,
`CHAT_STARTUP_RUNTIME_URL`, `CHAT_STARTUP_AUTHORITY_URL`,
`CHAT_STARTUP_BFF_OWNER_URL`, `CHAT_STARTUP_BFF_RUNTIME_URL`, and
`CHAT_TEST_REDIS_URL`, plus generated `CHAT_STARTUP_FIXTURE_NONCE` and
`LOCAL_TEST_EPOCH`. Its dedicated BFF schema contains only the owner's synthetic
[startup_fixture table](../../services/chat/test/fixtures/local-startup.sql);
all other tables/roles are the reviewed DDL/packets above.
Test providers and synthetic records live under `services/chat/test/fixtures`;
they are never default runtime bindings.

The positive test executes real #355 custody encryption, cookie-pair confirmation,
protected restore-control parsing and repeated BFF Chat session resolution through
restricted LOGINs. **Native Auth receivers/admission and Contract lookup remain
explicit test doubles.** This is not joint live Auth/Contract, gateway TLS or
production acceptance. Operators still provide those real bindings privately.

The fixture verifies default/missing/invalid binding denial, successful socket
join/send and HTTP history, foreign Origin, missing/foreign cookie, current session
revocation, and revoked/expired SEND with unchanged message counts. Existing #353
tests also assert zero INSERT attempts during withheld-resolver grant withdrawal.

Local real-BFF sends measured approximately 5.8?8.2 seconds; the new integration
client waits15 seconds for acknowledgements. The service's two-second per-authority
checks and existing runtime test deadlines are unchanged. Frontend acknowledgement
budgets, repeated-check latency and full live-spine performance still need joint
measurement; passing this fixture is not a latency acceptance decision.
