# Operations integration message — draft for the team

## Historical draft status - December 13, 2026

The message below is an unsent December 5 draft, retained for history. Its old
response dates and implementation status are superseded by the [primary checklist](member3-remaining-tasks.md)
and [verified #324-#327 progress record](member3-progress.md). Do not send it as a
current integration request without reconciling the exact remaining grants/model/
policy dependencies. Phase 3 deployment/production policy and Phase 4 product UI
remain open; Dispute belongs to Member 4, with Member 3 Payment/Notification
coordination only. This documentation update sends no teammate message.


Prepared December 5, 2026.

Hi everyone, the isolated Operations foundations are working: scheduling,
rescheduling/cancellation, attendance, work submission/approval and reminder
storage. The essential isolated Chat text-message demo is also implemented.
To connect Operations for our December 20 demo, I need these details and
agreements. Please reply by December 6 if possible with what is available,
an owner and a date for anything pending.

**Member 1 — frontend and BFF**

- Share the frontend/BFF repository or branch and startup commands. Which
  screens and BFF routes will call schedules, check-in/out, submission and
  publisher approval? Please share request/response shapes, identity handoff
  and expected error/conflict UI behavior.
- Confirm the minimum worker/publisher demo journey, time-zone/location
  inputs and completion-evidence format. Does attendance require QR/GPS
  for the demo? What consent and fallback experience should users see?

**Member 2 — Auth and assignment/contract authority**

- Confirm the accepted-assignment owner and lookup endpoint/adapter. Share
  an example binding assignment ID, contract ID, worker, publisher,
  lifecycle and revision, including cancellation/reassignment and errors.
- Confirm how Operations authenticates its service and verifies delegated
  accounts/sessions for its audience, including expiry and revocation.
  Share reviewed scopes, configuration names and public-key discovery.
  Please do not send credentials or private keys in the chat.
- Agree who can create/view/reschedule/cancel schedules, check in/out,
  submit and approve work, and in which lifecycle states. Confirm overlap
  rules, freshness/revisions and retry disclosure after reassignment,
  cancellation or revoked sessions.
- Confirm how Payment binds the exact approved submission to its
  assignment, worker, publisher and contract revision.

**Member 4 — platform, events and emergency matching**

- Confirm Operations' demo startup: Compose service/network names, ports,
  database provisioning/migrations, readiness checks, Gateway routing and
  service-trust setup. Share configuration names and the secure setup process.
- Agree broker endpoints, attendance/completion topic and schema ownership,
  event identifiers, consumer deduplication and retry/dead-letter behavior.
  I will implement the Operations publisher wiring.
- If emergency replacement is required for this demo, confirm the matching
  interface and authoritative availability/assignment checks. Otherwise,
  can we explicitly defer it together to protect the core delivery?

**Agreement from everyone**

Can we confirm this minimum demonstration: accepted assignment → schedule →
attendance → submission → publisher approval → Payment release? Please name
the owner and ready date for each remaining integration. For reminders,
please also identify who provides recipient eligibility/preferences and
verified destinations; I will implement the Operations/Notification handoff.

If a live dependency cannot be ready, let's explicitly agree and label its
fixture/simulator portion and record what is deferred. Business routes stay
denied until their live authority is wired and tested.

Reply format: **interface/decision · owner · branch or example · ready date ·
remaining blocker**. Then we can arrange a joint run before the December
17–19 final rehearsal.

## Existing proposals to review

- [Assignment revisions and lifecycle](../api/scheduling-assignment-revisions-v1.md)
- [Attendance evidence, retries and consent](../api/attendance-evidence-v1.md)
- [Reminder delivery handoff](../api/schedule-reminder-delivery-handoff-v1.md)
- [December 20 delivery plan](member3-december-delivery-plan.md)

These are requests for agreement; they do not establish live policy or
claim another member has accepted an interface.
