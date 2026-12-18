# Marketplace redesign integration matrix

Current Step C baseline: `512a6adef81f4658ddb43c380b256d69c2737e50` (#337–#340).
This supersedes the pre-rebase `374188b` contract snapshot. See the complete
[page/handler audit and evidence](member1-step-c-preparation-v1.md).

| UI surface | Exact browser boundary | Current classification / blocker |
|---|---|---|
| Landing / anonymous `/jobs` | GET `/api/v1/jobs`, only q/after/limit | LIVE_PUBLIC_API_WIRED in optional explicit non-prod composition; production/unconfigured unavailable |
| UUID details | GET `/api/v1/jobs/:id`, OPEN public projection | LIVE_PUBLIC_API_WIRED conditional; no deployment claim |
| Apply | POST `/api/v1/jobs/:id/applications`, message<=2000 | GATED_BFF_WIRED; independent current session/CSRF/intent, uncertain remains pending |
| Protected budget/sort search `/services` | Existing business GET `/api/v1/jobs`; minPay/maxPay; id_asc/id_desc/pay_asc/pay_desc/newest/oldest | GATED_BFF_WIRED; public factory intercepts same path and rejects richer selectors; reviewed attachment needed |
| Category/location/shift | No UI outbound selector | UNAVAILABLE_OR_UNIMPLEMENTED metadata; explicit error, no unfiltered fallback |
| Login | POST `/api/v1/auth/login`, GET session | UNAVAILABLE_OR_UNIMPLEMENTED browser delivery; existing lockout intact |
| Register / reset screens | Strict register/verify/password-reset BFF handlers exist | UNAVAILABLE_OR_UNIMPLEMENTED accepting UI; pre-auth CSRF/custody/payload/email gates absent |
| Chat HTTP/socket | Nullable MessageView; `/socket.io` existing wire | GATED_BFF_WIRED; neutral monotonic tombstones, no invented revision/event; handshake/full-window invalidation pending |
| `/worker`, `/publisher` | No account loader | STATIC_SHELL; no role authority |
| `/jobs/samples`, recommendations | Explicit local fixtures | MOCK_DATA, never failed-live fallback |
| PayHere / inbox / Reviews / ML | No accepting reviewed browser mappings | UNAVAILABLE_OR_UNIMPLEMENTED; native routes are not browser aliases |

Normal Auth, business and listing factories remain default-denying. Separate
`apps/admin` is unchanged; Marketplace `/admin` is404. No server credentials enter
browser storage or public environment variables. No new runtime flags are set.
