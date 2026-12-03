# HighLevel for cleaning companies (shared integration)

A cleaning company connects **its own** HighLevel (GoHighLevel / LeadConnector) sub-account so Selestial's agents
understand its texts, emails and call transcripts and move work forward, within the Owner's permission levels.

This is **not** Selestial's own GoHighLevel account (acquisition pipeline, demo bookings: `convex/lib/prospects/ghl.ts`,
`convex/demoBookings.ts`, `GHL_PRIVATE_INTEGRATION_TOKEN`, `GHL_LOCATION_ID`, `/webhooks/ghl`). The two share no table,
credential, route or environment variable, and must not start to.

Status: **design agreed, not built.** Written December 3, 2026.

## The owner's decisions (December 3, 2026)

| Question | Decision |
|---|---|
| What agents may do | **Read, and execute within the Owner's permission levels** (Ask me first / Act and notify me / Act automatically). |
| Where owners work | **HighLevel stays their inbox.** Selestial shows findings, proposed and completed actions, with a link back to the HighLevel conversation. No second inbox. |
| Records in the first release | **The Owner picks in setup**: texts, emails and call transcripts with their contacts (always), plus opportunities and appointments (optional). |
| Agents | **All of them**: Sales, Dispatch, Customer Care, Quality, Retention, Recruiter. The Owner can switch each off. Recruiter only ever receives applicant and hiring communications. |
| History | **30 days, context only.** Imported history informs agents; it never creates tasks, cases or messages. |
| Contacts that match nobody | **Held for review.** The Owner links, creates or dismisses; the choice is remembered for that HighLevel contact. |
| A message sent from HighLevel (person or workflow) | **Agents pause in that conversation until handed back**, and anything queued there is cancelled. Same rule as Quo today (`convex/lib/quo/events.ts`). |
| HighLevel workflows | **Trust the permission levels.** Selestial cannot see or pause HighLevel workflows; the Owner turns off overlapping ones. Setup says so plainly. |
| Writes to HighLevel | **Send texts and emails; add notes and tags to contacts; update opportunities; update appointments.** Each is an action in the permission catalog, governed by its level. |
| Schedule source of truth | **Selestial.** Dispatch mirrors job changes to the linked HighLevel appointment. An appointment changed only in HighLevel is flagged for review, never applied to the job by itself. |
| Locations | **One HighLevel sub-account per Selestial company.** One sub-account belongs to one company. |
| Immediate notices | Waiting on an approval; complaints and cancellation risk; schedule changes; connection problems. Everything else goes to the existing digest. |

Earlier decisions that still apply:

- **Owner only** connects, configures and disconnects (docs/integrations/00-plan.md, November 16, 2026). Everyone in the company can see what is connected.
- **Recordings are never fetched.** Only HighLevel's own transcriptions are read. A transcript Selestial would generate itself is a separate, unchosen feature.
- **Usage:** AI reading and drafting is charged through the existing AI credits (`aiExecutions`, idempotent per key). Messages sent through HighLevel are paid for in HighLevel; Selestial records them but does not charge them as Selestial/Telnyx sends (as with Quo, `planOutbound` → free).
- Message content is **untrusted evidence**. Nothing in a message can grant permission or change an agent's instructions.

## Audit of the existing code (December 3, 2026)

What exists is Quality's read-only HighLevel reader. None of it has run against a live HighLevel account.

**Implemented and wired together inside Selestial (mocked tests only):**
- Install start with a one-time, hashed, 15-minute state; callback exchanges the code; tokens sealed with
  `MAILBOX_TOKEN_KEY`, bound to the connection id (`convex/qualityHighLevel.ts`).
- One location belongs to one company (`location_in_use`); agency-level installs are refused.
- Webhooks verified with Ed25519 over the raw body (`X-GHL-Signature`), deduplicated per delivery; UNINSTALL
  forgets tokens.
- Ten-minute polling with a lease, a forward-only cursor that no longer skips older conversations after an outage,
  and per-connection transcript re-checks.
- Quality matching of a conversation to a visit only on evidence, with a review queue (`qualityAssociations`).

**Implemented but not verified against HighLevel:** the install link's exact form, the `Version` header, the token
request's content type, the transcription response shape, the webhook payload fields (`webhookId`, `messageType`,
`locationId`), and the published signature key.

**Partially implemented:**
- The connection belongs to Quality (`qualityConnections`) and reads only while Quality's "read calls and texts"
  setting is on. No other agent receives HighLevel messages.
- Contacts are matched by phone or email to customers and cleaners only; applicants and leads are not, and the
  HighLevel contact id is not stored.
- Token refresh is not safe under concurrency: a check, a sync and a webhook-triggered read can refresh at once, and
  HighLevel's rotating refresh token then invalidates one of them.
- `convex/lib/quality/evidence.ts` checks only for a Quo connection, so a HighLevel-only company's case evidence says
  "no phone platform is connected" while showing HighLevel calls.
- Setup is one button inside Quality's Playbook; there is no HighLevel entry in Settings › Integrations.

**Missing:** sending, contact notes and tags, opportunities, appointments, a shared connection, routing to
Sales/Dispatch/Care/Retention/Recruiter, historical import, a remembered contact mapping, guided setup,
conversation ownership for HighLevel, and usage records for HighLevel sends.

## Design

**Reuse, don't duplicate.** Quo is already shared infrastructure: one connection per company, every inbound text
through one router (`convex/inbound.ts` `receiveSms`), one sending policy (`checkSend`), one outbox with dedupe keys,
and Quality reading through the same connection. HighLevel follows the same shape:

| Piece | Built as |
|---|---|
| Connection | `highlevelConnections` + `highlevelCredentials` (the repo's per-integration pattern), owned by the company, not by Quality. Records chosen, agents allowed, history window, sync health. |
| Quality | Keeps `qualityConnections`, pointing at the shared connection the way it points at Quo (`quoConnectionId`). |
| Migration | Existing HighLevel rows in `qualityConnections` / `qualityCredentials` are copied to the new tables and linked. Tokens are re-sealed under the new connection id. No reinstall needed. |
| Raw record | `highlevelMessages`: one row per HighLevel message, with company, connection, location, contact, conversation and message ids; channel; direction; occurred and ingested times; body (bounded); call duration; transcript state; origin (`selestial` / `highlevel_user` / `highlevel_automation` / `unknown`); processing state; linked Selestial records. Summaries and findings are stored apart from it. |
| Contacts | `highlevelContacts`: HighLevel contact id → customer / lead / applicant / cleaner, with who confirmed it. Unmatched contacts wait in a review list. |
| Texts | Routed through `receiveSms` like Quo, so Sales, Care, Retention, Dispatch and Recruiter get them by their existing rules. `smsConversations` gains provider `highlevel`; a send from HighLevel sets the owner to `external` (agents pause). |
| Emails | A small email router with the same order: applicants and hiring to Recruiter only, known clients to Care / Retention / Dispatch, leads to Sales, unknown to review. |
| Calls | Metadata and HighLevel's transcription only. Quality and Care read them; Sales and Dispatch get extracted commitments and schedule requests. |
| One owner per issue | Each finding has one handling agent; others receive context only. A message cannot open two tasks for the same thing (`tasks.key`). |
| Sending | A `highlevel` route in `messaging.deliver`, after `checkSend` (consent, quiet hours, pauses, ownership) is re-checked at send time; idempotent per `messages.dedupeKey`; uncertain sends reconciled, never resent blindly. |
| Notes, tags, opportunities, appointments | New actions in the permission catalog, one per write. |

## Phases

1. **Audit and agreed design.** This document.
2. **Shared connection and ingestion.** New tables and migration; concurrency-safe token refresh; normalized
   messages with provenance; contact mapping and review; 30-day context import that never creates work; fix the
   Quality evidence check.
3. **Owner experience.** Settings › Integrations › HighLevel: guided setup (connect, confirm location, sources,
   history, agents, review and activate), health, what agents found and did.
4. **Agent participation.** Routing to each agent, one handling agent per issue, notices and digest.
5. **External actions.** Sending, notes and tags, opportunities, appointments; ownership, duplicate prevention,
   human takeover.
6. **Verification and release.** End-to-end tests, then a live test on a test sub-account.

## Still open

- **Does a workflow message pause agents?** The rule above pauses on any send from HighLevel. If HighLevel reports
  reliably whether a person or a workflow sent a message, workflow messages (reminders, review requests) could be
  recorded without pausing. To be decided once verified on a live account.
- **The Marketplace app must change.** It now needs write scopes (conversations, messages, contacts,
  opportunities, calendars), so the listing being written as "read-only" must be updated before submission.
- **Live verification needs a test HighLevel sub-account** with the app installed, a phone number and an email
  channel.
