# Marketplace redesign integration matrix

Baseline `374188b` (#335); full `docs/FRONTEND_API_GUIDE.md` reviewed before app edits.
Root main is dirty (`next-env.d.ts`, untracked generated AGENTS.md); preserved.
PR #334 remains open; this blue redesign supersedes its visual proposal, without
merging that branch. No approved replacement logo exists on main; retain GigZLK wordmark.

| Screen/action / browser route | Documented operation / method | Input → output | Authority | Filters/pagination | Classification / missing dependency |
|---|---|---|---|---|---|
| Landing featured / `/`; browse `/jobs` | GET `/api/v1/jobs` (§3) | `{q?,after?,limit?}` → JobPage `{items:Job[],nextCursor}` | Server session, discovery/disclosure | q<=120, UUID after, limit1..100 | DOCUMENTED_BUT_UNAVAILABLE: typed BFF installed; normal provider denies503; no public anonymous listing endpoint |
| Detail `/jobs/:id` | GET `/api/v1/jobs/:id` | UUID → Job, integer budgetMinor | Open discovery/disclosure | None | DOCUMENTED_BUT_UNAVAILABLE: normal authority denies |
| Apply `/jobs/:id` | POST `/api/v1/jobs/:id/applications` | `{message}`<=2000 → Application | Current WORKER application permission, Origin/CSRF, durable intent | No approved automatic retry | DOCUMENTED_BUT_UNAVAILABLE: reuse existing browser mutation guard; timeout retains pending |
| Message / `/services` | POST `/api/v1/chat/conversations` | `{assignmentId}` → `{conversationId}` | Assignment membership | No job-ID alias | DOCUMENTED_BUT_UNAVAILABLE; no direct job conversation creation |
| Login `/login` | POST `/api/v1/auth/login`, GET `/api/v1/auth/session` | `{email,password}` → no enabled delivery success; session code only | Reviewed custody/CSRF; service failures distinct | None | DOCUMENTED_BUT_UNAVAILABLE; don't collect passwords while normal delivery denies |
| Register `/register`, reset `/forgot-password`, verification | Native register/verify only; no browser mappings | Native `{email,password}` / `{token}`; reset unspecified | Missing reviewed browser mapping | None | MISSING_CONTRACT for browser registration/reset/verification; explanatory UI only |
| Join Free | Navigate `/register` | None | None | None | IMPLEMENTED_AND_AVAILABLE navigation to honest unavailable screen |
| Categories | Navigate `/jobs` | None | None | No canonical category/location/pay/sort BFF keys | MISSING_CONTRACT for those filters; no invented parameters |
| Browse search/cursor | GET BFF as above | Typed q/after/limit; no fake total | Same as discovery | URL restored, next cursor only | DOCUMENTED_BUT_UNAVAILABLE runtime, test transport exercises success |
| Chat history/socket | Existing `/services`, `/socket.io`, default namespace, chat:join/chat:message/notification:push | Guide §9 | Accepting browser handshake absent | Explicit reconnect/history | CONTRACT_CONFLICT native body:null vs BFF string; leave disabled, no new socket wiring |
| PayHere / inbox / ML | No BFF mappings | Native DTOs aren't browser aliases | Owner authority absent | None | MISSING_CONTRACT; no invented browser endpoints or escrow claim |

Verified runtime sources: `server/upstreams/runtime.ts` literal readiness false,
`server/auth/runtime.ts` denied dependencies, `packages/bff/service-contracts.ts`,
Marketplace jobs controller and `infrastructure/gateway/nginx.conf` public404.
Product roles remain WORKER/PUBLISHER/ADMIN; display audience isn't authority.
No IMPLEMENTED_AND_AVAILABLE live business integration is claimed.

Latest blue direction overrides Forest/Lime. Header is anonymous-safe; no locally
inferred authenticated navigation. Existing operational/service screens remain.
No contract/gate edits. Missing financial unit, location, schedule, publisher,
requirements and rating fields stay absent or explicitly unavailable.
